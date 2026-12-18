#!/usr/bin/env python3
"""Geocode New Taipei motorcycle parking-bay addresses with OpenStreetMap Nominatim.

Results go to data/geocache.json:  { "<區>|<原始地址>": [lat, lon, precision] | null }
precision: "house" = 門牌, "poi" = 地標/公園, "road" = 只到路段 (約略)

Nominatim usage policy: max 1 request/second, identify the app, cache results.
Only addresses missing from the cache are looked up, so monthly runs are short.

Usage: python scripts/geocode_bays.py [--limit N] [--bays-csv FILE]
"""
import argparse
import csv
import io
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request

ROOT = os.path.join(os.path.dirname(__file__), "..")
CACHE = os.path.join(ROOT, "data", "geocache.json")
BAYS_URL = "https://data.ntpc.gov.tw/api/datasets/68243cc9-706e-4bf5-96ba-979e0b90d1aa/csv/file"
UA = {"User-Agent": "moto-parking-map/1.0 (open-data map; https://github.com/simon880502/moto-parking-map_NTPC_TPC)"}
CN = dict(zip("123456789", "一二三四五六七八九"))
# New Taipei bounding box (with margin)
BBOX = (24.6, 25.35, 121.25, 122.05)

_last = 0.0


def nominatim(params):
    global _last
    wait = 1.1 - (time.time() - _last)
    if wait > 0:
        time.sleep(wait)
    url = "https://nominatim.openstreetmap.org/search?" + urllib.parse.urlencode(
        {**params, "format": "jsonv2", "countrycodes": "tw", "limit": 1})
    for attempt in range(3):
        try:
            _last = time.time()
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30) as r:
                d = json.load(r)
            if not d:
                return None
            lat, lon = float(d[0]["lat"]), float(d[0]["lon"])
            if not (BBOX[0] < lat < BBOX[1] and BBOX[2] < lon < BBOX[3]):
                return None
            return round(lat, 6), round(lon, 6)
        except Exception as e:  # noqa: BLE001
            print(f"  retry {attempt + 1}: {e}", file=sys.stderr)
            time.sleep(5 * (attempt + 1))
    return None


def parse(addr):
    """Return (road, house_no, poi) from a messy address string."""
    a = addr.strip()
    poi = re.split(r"[（(]", a)[0].strip()
    a = re.sub(r"[（(].*?[)）]", "", a)
    a = re.sub(r"(\d)段", lambda m: CN[m.group(1)] + "段", a)
    m = re.match(r"(.*?[路街道](?:[一二三四五六七八九]段)?(?:\d+巷)?(?:\d+弄)?)(\d+)?", a)
    if not m:
        return None, None, poi or None
    return m.group(1), m.group(2), None


def geocode(area, addr):
    road, num, poi = parse(addr)
    if road and num:
        r = nominatim({"street": f"{num}號 {road}", "city": area, "state": "新北市"})
        if r:
            return [*r, "house"]
    if poi:
        r = nominatim({"q": f"{poi}, {area}, 新北市"})
        if r:
            return [*r, "poi"]
    if road:
        r = nominatim({"q": f"{road}, {area}, 新北市"})
        if r:
            return [*r, "road"]
    return None


def load_rows(path):
    if path:
        raw = open(path, "rb").read()
    else:
        with urllib.request.urlopen(urllib.request.Request(BAYS_URL, headers=UA), timeout=300) as r:
            raw = r.read()
    return list(csv.DictReader(io.StringIO(raw.decode("utf-8-sig", errors="replace"))))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=0, help="max new addresses this run (0 = all)")
    ap.add_argument("--bays-csv", help="use a local copy of the bays CSV")
    a = ap.parse_args()

    cache = json.load(open(CACHE, encoding="utf-8")) if os.path.exists(CACHE) else {}
    rows = load_rows(a.bays_csv)
    todo = []
    for r in rows:
        key = f"{(r.get('area') or '').strip()}區|{(r.get('address') or '').strip()}"
        if key not in cache and key not in todo:
            todo.append(key)
    if a.limit:
        todo = todo[: a.limit]
    print(f"{len(cache)} cached, {len(todo)} to geocode", file=sys.stderr)

    for i, key in enumerate(todo, 1):
        area, addr = key.split("|", 1)
        cache[key] = geocode(area, addr)
        if i % 25 == 0 or i == len(todo):
            with open(CACHE, "w", encoding="utf-8") as f:
                json.dump(cache, f, ensure_ascii=False, indent=0, sort_keys=True)
            found = sum(1 for k in todo[:i] if cache[k])
            print(f"  {i}/{len(todo)}  found {found}", file=sys.stderr)

    with open(CACHE, "w", encoding="utf-8") as f:
        json.dump(cache, f, ensure_ascii=False, indent=0, sort_keys=True)
    prec = {}
    for v in cache.values():
        k = v[2] if v else "none"
        prec[k] = prec.get(k, 0) + 1
    print(json.dumps(prec), file=sys.stderr)


if __name__ == "__main__":
    main()
