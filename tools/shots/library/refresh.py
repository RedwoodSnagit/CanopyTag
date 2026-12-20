"""Build a private local file list. No browser, capture, cleanup or network access."""
from collections import Counter
from datetime import datetime
import hashlib
from html import escape
import json
from pathlib import Path
import re
from tempfile import NamedTemporaryFile

HERE = Path(__file__).resolve().parent
REVIEWS = HERE / "Reviews"
RECORDS = HERE / "Records"
MANAGED = re.compile(r"--shot-[0-9a-f]{16}\.(?:png|html)$", re.IGNORECASE)


def safe(path):
    return not path.is_symlink() and not (getattr(path.lstat(), "st_file_attributes", 0) & 1024)


def sha(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def pictures(folder):
    if folder.is_dir() and safe(folder):
        for p in folder.iterdir():
            if p.name.startswith(".") or not safe(p):
                continue
            if p.is_dir():
                yield from pictures(p)
            elif p.is_file() and not MANAGED.search(p.name) and p.suffix.lower() in (".png", ".jpg", ".jpeg", ".webp"):
                parts = p.relative_to(REVIEWS).parts
                yield (p.stat().st_mtime, p, p.name, parts[0] if len(parts)>1 else "Unfiled",
                       " / ".join(parts[1:-1]) or "Review", "Image", "Local file")


def collection(folder, issues):
    index = folder / "index.json"
    lock = folder / "write.lock"
    if not folder.is_dir() or not safe(folder) or not safe(index) or lock.exists():
        raise ValueError("Collection unavailable")
    raw = index.read_bytes()
    data = json.loads(raw)
    if data.get("version") != 2 or not isinstance(data.get("items"), list):
        raise ValueError("Invalid collection")
    project = data["project"]
    def check_part(name):
        if not re.fullmatch(r"[a-zA-Z0-9_-][a-zA-Z0-9 _.-]{0,59}", name) or name.endswith((" ", ".")):
            raise ValueError("Invalid folder")
    check_part(project)
    seen = set()
    for item in data["items"]:
        key, kind = item["id"], item["kind"]
        if key in seen or not re.fullmatch("[0-9a-f]{16}", key) or kind not in ("shot", "gallery"):
            raise ValueError("Invalid record")
        seen.add(key)
        review, name = item["file"].split("/")
        check_part(review)
        gallery = kind == "gallery"
        suffix = "--shot-" + key + (".html" if gallery else ".png")
        if not name.endswith(suffix) or not re.fullmatch(r"[a-zA-Z0-9_-][a-zA-Z0-9 _.-]{0,31}",name[:-len(suffix)]):
            raise ValueError("Invalid file")
        path = REVIEWS / project / review / name
        try:
            verified = (all(safe(d) for d in [REVIEWS, path.parent.parent, path.parent, path])
                        and path.is_file() and path.stat().st_nlink == 1 and sha(path) == item["sha256"])
        except OSError:
            verified = False
        if not verified:
            issues.append(f"Check {project} / {review} / {key} for a missing or changed file")
            continue
        when = datetime.fromisoformat(item["created_at"]).timestamp()
        state = {"reviewed":"Finished", "review":"Open", "kept":"Kept", "temporary":"Temporary"}[item["state"]]
        yield (when, path, item.get("label") or item["subject"], project, item["subject"],
               "Gallery" if gallery else "Managed PNG", state)
    if raw != index.read_bytes() or lock.exists():
        raise RuntimeError("Refresh again")


def main():
    if not REVIEWS.is_dir() or not safe(REVIEWS):
        raise SystemExit("Copy the list tools beside your private Reviews folder before running.")
    issues = []
    if (Path.home() / ".canopytag" / "shots").exists():
        issues.append("Old Shots folder detected. Check for an outdated command before cleanup.")
    items = list(pictures(REVIEWS))
    if RECORDS.exists():
        if not RECORDS.is_dir() or not safe(RECORDS):
            raise RuntimeError("Check the Records directory before refreshing.")
        for folder in sorted(RECORDS.iterdir()):
            if not re.fullmatch("[a-f0-9]{24}", folder.name):
                continue
            try:
                verified = list(collection(folder, issues))
            except (OSError, ValueError, RuntimeError, KeyError, TypeError, AttributeError, OverflowError):
                issues.append("Check Records/" + folder.name + " for an active writer, missing or changed files")
                continue
            items.extend(verified)
    rows = []
    counts = Counter(r[5] for r in items)
    for when, path, label, project, subject, kind, state in sorted(items, key=lambda it:-it[0]):
        stamp = datetime.fromtimestamp(when).strftime("%Y-%m-%d %H:%M")
        url = path.as_uri()
        rows.append(f'<tr data-type="{kind}" data-state="{state}"><td><a href="{url}" target="_blank" '
                    f'rel="noreferrer">{escape(label)}</a></td><td>{escape(project)}</td><td>{escape(subject)}</td>'
                    f'<td>{kind}</td><td>{state}</td><td>{stamp}</td></tr>')
    top = f'{counts["Image"]} ordinary images · {counts["Gallery"]} galleries · {counts["Managed PNG"]} managed PNGs'
    template=(HERE/"list.html").read_text(encoding="utf8")
    page=(template.replace("{{summary}}",top)
          .replace("{{checked}}",datetime.now().astimezone().strftime("%Y-%m-%d %H:%M %Z"))
          .replace("{{issues}}",escape(" · ".join(issues))).replace("{{rows}}","\n".join(rows)))
    with NamedTemporaryFile(mode="w",encoding="utf-8",dir=HERE,delete=False) as temp:
        temp.write(page)
    Path(temp.name).replace(HERE/"index.html")
    print(top, "·",len(issues),"warnings")


if __name__ == "__main__":
    main()
