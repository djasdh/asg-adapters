/** 生成在网关 python 工具中执行的真实调用探针。
 *
 * 探针只输出受控 JSON 检查项（kind/ref/status/code），不输出对象正文、候选文本、
 * 上游 stdout/stderr 或异常消息，避免敏感响应体进入报告。
 */

export const PROBE_LIMITS = {
  max_examples_per_type: 1,
  max_object_examples: 8,
  max_candidates: 2,
  max_search_calls: 2,
  max_links: 4,
  max_link_depth: 2,
};

export function buildProbeScript(config) {
  const merged = { ...PROBE_LIMITS, ...config };
  return `import json

CONFIG = json.loads(${JSON.stringify(JSON.stringify(merged))})

checks = []
UNTESTED_CODES = {
    "SEARCH_AUTH_REQUIRED",
    "OBJECT_AUTH_REQUIRED",
    "PYTHON_MISSING",
    "OBJECT_DENIED",
    "OBJECT_DISABLED",
}
PLUGIN_ID = CONFIG["plugin_id"]
EXPECTED_TYPES = set(CONFIG["expected_objects"])


def record(kind, status, ref=None, code=None):
    item = {"kind": kind, "status": status}
    if isinstance(ref, str) and ref:
        item["ref"] = ref[:240]
    if isinstance(code, str) and code:
        item["code"] = code[:120]
    checks.append(item)


def safe_code(exc):
    code = getattr(exc, "code", None)
    if isinstance(code, str):
        text = code.strip()
        if text and len(text) <= 120 and all(ch.isalnum() or ch in "._:-" for ch in text):
            return text
    return "CALL_FAILED"


def status_of(code):
    if code in UNTESTED_CODES:
        return "untested"
    return "failed"


def ref_namespace(ref):
    if not isinstance(ref, str) or "@" not in ref:
        return None
    return ref.split("@", 1)[0]


def record_ref(rec):
    if not isinstance(rec, dict):
        return None
    ref = rec.get("ref")
    if isinstance(ref, str) and ref.strip():
        return ref
    return None


def valid_object(obj, ref):
    if not isinstance(obj, dict):
        return False
    if obj.get("ref") != ref:
        return False
    if not isinstance(obj.get("type"), str) or obj.get("type") not in EXPECTED_TYPES:
        return False
    if obj.get("data") in (None, "", {}):
        return False
    version = obj.get("version")
    if version is not None and (not isinstance(version, str) or not version.strip()):
        return False
    if "links" in obj and not isinstance(obj["links"], dict):
        return False
    return True


def make_ref_record(value):
    ref = record_ref(value)
    if not ref:
        return None
    rec = {"ref": ref}
    version = value.get("version")
    if isinstance(version, str) and version.strip():
        rec["version"] = version
    return rec


def link_entries(obj):
    entries = []
    links = obj.get("links")
    if isinstance(links, dict):
        for key, value in links.items():
            rec = make_ref_record(value)
            if rec:
                entries.append(("link-resolve", key, rec))
    if obj.get("type") != "collection":
        return entries
    data = obj.get("data")
    items = data.get("items") if isinstance(data, dict) else None
    if not isinstance(items, list):
        return entries
    for value in items:
        rec = make_ref_record(value)
        if rec:
            entries.append(("item-resolve", None, rec))
    return entries


class LinkFollower:
    def __init__(self):
        self.seen = set()
        self.count = 0
        self.queue = []

    def enqueue(self, obj):
        self.queue.append((obj, 0))

    def run(self):
        while self.queue and self.count < CONFIG["max_links"]:
            obj, depth = self.queue.pop(0)
            self.follow(obj, depth)

    def follow(self, obj, depth):
        for kind, _key, rec in link_entries(obj):
            if self.count >= CONFIG["max_links"]:
                return
            self.visit(kind, rec, depth)

    def visit(self, kind, rec, depth):
        ref = rec["ref"]
        key = (ref, rec.get("version"))
        if key in self.seen:
            return
        self.seen.add(key)
        if ref_namespace(ref) != PLUGIN_ID:
            record(kind, "untested", ref, "EXTERNAL_REF")
            return
        skip_reason = CONFIG.get("skip_calls_reason")
        if skip_reason:
            record(kind, "untested", ref, skip_reason)
            return
        self.count += 1
        try:
            obj = fetch(rec)
        except Exception as exc:
            code = safe_code(exc)
            record(kind, status_of(code), ref, code)
            return
        if not valid_object(obj, ref):
            record(kind, "failed", ref, "OBJECT_INVALID_RESULT")
            return
        record(kind, "passed", ref)
        if depth + 1 < CONFIG["max_link_depth"]:
            self.queue.append((obj, depth + 1))


def do_resolve(kind, value, display_ref, expected_type=None):
    skip_reason = CONFIG.get("skip_calls_reason")
    if skip_reason:
        record(kind, "untested", display_ref, skip_reason)
        return None
    try:
        obj = fetch(value)
    except Exception as exc:
        code = safe_code(exc)
        record(kind, status_of(code), display_ref, code)
        return None
    if not valid_object(obj, display_ref):
        record(kind, "failed", display_ref, "OBJECT_INVALID_RESULT")
        return None
    if expected_type is not None and obj["type"] != expected_type:
        record(kind, "failed", display_ref, "OBJECT_TYPE_MISMATCH")
        return None
    record(kind, "passed", display_ref)
    return obj


def discover_objects():
    try:
        items = discover(PLUGIN_ID, tool="object", match="exact", limit=50)
    except Exception as exc:
        code = safe_code(exc)
        record("object-discover", status_of(code), PLUGIN_ID, code)
        return {}
    ours = []
    if isinstance(items, list):
        for item in items:
            if not isinstance(item, dict):
                continue
            if item.get("tool") == "object" and item.get("sourceId") == PLUGIN_ID:
                ours.append(item)
    if not ours:
        record("object-discover", "failed", PLUGIN_ID, "OBJECT_NOT_DISCOVERED")
        return {}
    record("object-discover", "passed", PLUGIN_ID)
    by_type = {}
    for item in ours:
        cap = item.get("capability")
        if isinstance(cap, dict) and isinstance(cap.get("type"), str):
            by_type[cap["type"]] = cap
    for obj_type in CONFIG["expected_objects"]:
        if obj_type not in by_type:
            record("object-discover", "failed", obj_type, "OBJECT_TYPE_NOT_DISCOVERED")
    return by_type


def collect_object_examples(by_type):
    examples = []
    for obj_type in CONFIG["expected_objects"]:
        cap = by_type.get(obj_type)
        values = cap.get("examples") if isinstance(cap, dict) else None
        valid = []
        if isinstance(values, list):
            for value in values:
                if isinstance(value, str) and value.strip():
                    valid.append(value)
        if not valid:
            record("object-resolve", "untested", obj_type, "NO_EXAMPLE")
            continue
        examples.extend((obj_type, ref) for ref in valid[: CONFIG["max_examples_per_type"]])
    return examples


def run_object_phase(follower):
    by_type = discover_objects()
    if not by_type:
        return
    examples = collect_object_examples(by_type)
    limit = CONFIG["max_object_examples"]
    for obj_type, example in examples[:limit]:
        obj = do_resolve("object-resolve", example, example, obj_type)
        if obj is not None:
            follower.enqueue(obj)
    if len(examples) > limit:
        record("object-resolve", "untested", examples[limit][1], "EXAMPLE_LIMIT")


def is_our_search_item(item, wanted, excluded):
    if not isinstance(item, dict) or item.get("tool") != "search":
        return False
    sid = item.get("sourceId")
    if not isinstance(sid, str):
        return False
    if wanted:
        return sid in wanted
    if sid in excluded:
        return False
    return sid.startswith("gateway.search:") or sid.startswith("gateway.reverse_image:")


def discover_search_items():
    try:
        items = discover("", tool="search", limit=50)
    except Exception as exc:
        code = safe_code(exc)
        record("search-discover", status_of(code), PLUGIN_ID, code)
        return []
    raw = items if isinstance(items, list) else []
    wanted = set(CONFIG["expected_sources"])
    excluded = set(CONFIG["exclude_source_ids"])
    ours = [item for item in raw if is_our_search_item(item, wanted, excluded)]
    found = {item["sourceId"] for item in ours}
    for sid in CONFIG["expected_sources"]:
        if sid not in found:
            record("search-discover", "failed", sid, "SEARCH_SOURCE_NOT_DISCOVERED")
    if not ours and not wanted:
        record("search-discover", "failed", PLUGIN_ID, "SEARCH_SOURCE_NOT_DISCOVERED")
    for sid in sorted(found):
        record("search-discover", "passed", sid)
    return ours


def group_by_source(items):
    groups = {}
    for item in items:
        groups.setdefault(item["sourceId"], []).append(item)
    return groups


def category_queries(items):
    queries = []
    for item in items:
        cap = item.get("capability")
        if not isinstance(cap, dict):
            continue
        category = cap.get("category") if isinstance(cap.get("category"), str) else None
        examples = cap.get("examples")
        if not isinstance(examples, list):
            continue
        for example in examples:
            if isinstance(example, str) and example.strip():
                queries.append((category, example))
                break
    return queries


def plan_source_queries(sid, items):
    for item in items:
        if item.get("available") is not True:
            record("search", "untested", sid, "SOURCE_UNAVAILABLE")
            return []
    queries = category_queries(items)
    if queries:
        return queries
    return [(None, CONFIG["fallback_query"])]


def build_search_plan(groups):
    plan = []
    for sid in sorted(groups):
        for category, query in plan_source_queries(sid, groups[sid]):
            plan.append((sid, category, query))
    return plan


def limit_search_plan(plan):
    seen = set()
    out = []
    for sid, category, query in plan:
        key = (sid, category, query)
        if key in seen:
            continue
        seen.add(key)
        out.append((sid, category, query))
        if len(out) >= CONFIG["max_search_calls"]:
            break
    return out


def valid_hits(hits):
    for hit in hits:
        if not isinstance(hit, dict):
            return False
        ref = hit.get("ref")
        if not isinstance(ref, str) or not ref.strip():
            return False
        if not isinstance(hit.get("text"), str):
            return False
    return True


def execute_search(sid, category, query):
    try:
        kwargs = {"engines": [sid], "limit": 3}
        if category is not None:
            kwargs["categories"] = [category]
        hits = search(query, **kwargs)
    except Exception as exc:
        code = safe_code(exc)
        record("search", status_of(code), sid, code)
        return None
    if not isinstance(hits, list):
        record("search", "failed", sid, "SEARCH_INVALID_RESULT")
        return None
    if not valid_hits(hits):
        record("search", "failed", sid, "SEARCH_INVALID_CANDIDATE")
        return None
    if hits:
        record("search", "passed", sid)
    return hits


def process_hits(sid, hits, follower):
    if not hits:
        record("candidate-resolve", "untested", sid, "NO_CANDIDATES")
        return
    limit = CONFIG["max_candidates"]
    for hit in hits[:limit]:
        ref = hit["ref"]
        if ref_namespace(ref) != PLUGIN_ID:
            record("candidate-resolve", "untested", ref, "EXTERNAL_REF")
            continue
        value = {"ref": ref}
        version = hit.get("version")
        if isinstance(version, str) and version.strip():
            value["version"] = version
        obj = do_resolve("candidate-resolve", value, ref)
        if obj is not None:
            follower.enqueue(obj)
    if len(hits) > limit:
        record("candidate-resolve", "untested", hits[limit]["ref"], "CANDIDATE_LIMIT")


def run_search_phase(follower):
    items = discover_search_items()
    if not items:
        return
    groups = group_by_source(items)
    skip_reason = CONFIG.get("skip_calls_reason")
    if skip_reason:
        for sid in sorted(groups):
            record("search", "untested", sid, skip_reason)
        return
    plan = limit_search_plan(build_search_plan(groups))
    stopped = False
    for sid, category, query in plan:
        if stopped:
            record("search", "untested", sid, "SEARCH_ABORTED")
            continue
        hits = execute_search(sid, category, query)
        if hits is None:
            stopped = True
            continue
        process_hits(sid, hits, follower)


follower = LinkFollower()
try:
    if CONFIG["expect_objects"]:
        run_object_phase(follower)
    if CONFIG["expect_search"]:
        run_search_phase(follower)
    follower.run()
except Exception:
    record("python-probe", "failed", None, "PROBE_EXCEPTION")

print(json.dumps({"checks": checks}, ensure_ascii=False))
`;
}
