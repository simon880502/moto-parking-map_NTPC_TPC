#!/usr/bin/env python3
"""Download Taipei / New Taipei open data and build data/*.json for the map.

Sources (all government open data):
  - 臺北市路邊停車格位 (SHP, cell polygons, TWD97)        data.taipei dataset 128288
  - 臺北市公有/民營停車場 (TCMSV_alldesc.json, TWD97)      data.gov.tw dataset 128435
  - 新北市路邊停車空位查詢 (CSV, WGS84 per cell)            data.gov.tw dataset 122901
  - 新北市路外公共停車場資訊 (CSV, TWD97)                   data.gov.tw dataset 122955
  - 新北市機車停車彎資訊 (CSV, address only)                data.gov.tw dataset 125781

Usage: python scripts/build_data.py [--cache DIR]
With --cache, downloaded files are kept in DIR and reused if present.
"""
import argparse
import csv
import io
import json
import math
import os
import sys
import tempfile
import time
import urllib.request
import zipfile
from collections import defaultdict
from datetime import datetime, timezone, timedelta

import shapefile  # pyshp
from pyproj import Transformer

SRC = {
    "tp_cells": "https://data.taipei/api/dataset/5a911ea5-1694-4301-808e-e1780d971611/resource/7e2f32a0-9201-4666-a0ed-11034e6c2b66/download",
    "tp_lots": "https://tcgbusfs.blob.core.windows.net/blobtcmsv/TCMSV_alldesc.json",
    "ntpc_cells": "https://data.ntpc.gov.tw/api/datasets/54a507c4-c038-41b5-bf60-bbecb9d052c6/csv/file",
    "ntpc_lots": "https://data.ntpc.gov.tw/api/datasets/b1464ef0-9c7c-4a6f-abf7-6bdf32847e68/csv/file",
    "ntpc_bays": "https://data.ntpc.gov.tw/api/datasets/68243cc9-706e-4bf5-96ba-979e0b90d1aa/csv/file",
}

# Taipei pktype codes that are motorcycle spaces -> category index
#   0 一般機車格, 1 汽機車彈性共用, 2 身障機車格, 3 時段性禁停機車
TP_MOTO_TYPES = {"02": 0, "11": 0, "131": 0, "23": 0, "22": 1, "04": 2, "18": 2, "19": 3}
CATEGORIES = ["機車格", "汽機車共用格", "身障機車格", "時段性禁停機車格"]
GRID_M = 40  # merge cells of the same road within this grid size (metres)

twd97 = Transformer.from_crs("EPSG:3826", "EPSG:4326", always_xy=True)


def log(*a):
    print(*a, file=sys.stderr, flush=True)


def fetch(key, cache):
    path = os.path.join(cache, key) if cache else None
    if path and os.path.exists(path) and os.path.getsize(path) > 0:
        log(f"[cache] {key}")
        with open(path, "rb") as f:
            return f.read()
    url = SRC[key]
    last = None
    for attempt in range(4):
        try:
            log(f"[get] {key} {url}")
            req = urllib.request.Request(url, headers={"User-Agent": "moto-parking-map/1.0", "Accept-Encoding": "identity"})
            with urllib.request.urlopen(req, timeout=600) as r:
                data = r.read()
            if not data:
                raise RuntimeError("empty response")
            if path:
                with open(path, "wb") as f:
                    f.write(data)
            return data
        except Exception as e:  # noqa: BLE001
            last = e
            log(f"  retry {attempt + 1}: {e}")
            time.sleep(5 * (attempt + 1))
    raise RuntimeError(f"download failed: {key}: {last}")


def r6(v):
    return round(v, 6)


def build_tp_cells(raw):
    """Aggregate Taipei motorcycle cell polygons into points with counts."""
    with tempfile.TemporaryDirectory() as tmp:
        with zipfile.ZipFile(io.BytesIO(raw)) as z:
            z.extractall(tmp)
        shp = next(os.path.join(tmp, n) for n in os.listdir(tmp) if n.lower().endswith(".shp"))
        sf = shapefile.Reader(shp, encoding="utf-8", encodingErrors="replace")
        names = [f[0] for f in sf.fields[1:]]
        i_type, i_road, i_area = names.index("pktype"), names.index("roadname"), names.index("area_name")
        groups = defaultdict(lambda: [0.0, 0.0, 0])
        total = 0
        for sr in sf.iterShapeRecords():
            rec = sr.record
            cat = TP_MOTO_TYPES.get(str(rec[i_type]).strip())
            if cat is None:
                continue
            pts = sr.shape.points
            if not pts:
                continue
            x = sum(p[0] for p in pts) / len(pts)
            y = sum(p[1] for p in pts) / len(pts)
            road = (rec[i_road] or "").strip()
            area = (rec[i_area] or "").strip()
            key = (cat, road, area, int(x // GRID_M), int(y // GRID_M))
            g = groups[key]
            g[0] += x
            g[1] += y
            g[2] += 1
            total += 1
    out = []
    for (cat, road, area, _, _), (sx, sy, n) in groups.items():
        lon, lat = twd97.transform(sx / n, sy / n)
        out.append({"lat": r6(lat), "lon": r6(lon), "n": n, "cat": cat, "road": road, "area": area, "city": "臺北市"})
    log(f"Taipei: {total} motorcycle cells -> {len(out)} points")
    return out, total


def read_csv(raw):
    text = raw.decode("utf-8-sig", errors="replace")
    return list(csv.DictReader(io.StringIO(text)))


def build_ntpc_cells(raw):
    rows = read_csv(raw)
    groups = defaultdict(lambda: [0.0, 0.0, 0, ""])
    total = 0
    for r in rows:
        name = r.get("name", "")
        if "機車" not in name:
            continue
        try:
            lat, lon = float(r["latitude"]), float(r["longitude"])
        except (KeyError, ValueError):
            continue
        if not (24 < lat < 26 and 121 < lon < 122.5):
            continue
        cat = 2 if "身心障礙" in name else 0
        road = r.get("roadname", "").strip()
        key = (cat, road, round(lat / 0.0004), round(lon / 0.0004))
        g = groups[key]
        g[0] += lat
        g[1] += lon
        g[2] += 1
        g[3] = f"{r.get('pay', '')} {r.get('paycash', '')}".strip()
        total += 1
    out = []
    for (cat, road, _, _), (slat, slon, n, fee) in groups.items():
        out.append({"lat": r6(slat / n), "lon": r6(slon / n), "n": n, "cat": cat, "road": road, "area": "", "city": "新北市", "fee": fee})
    log(f"New Taipei roadside: {total} motorcycle cells -> {len(out)} points")
    return out, total


def tw97(x, y):
    try:
        x, y = float(x), float(y)
    except (TypeError, ValueError):
        return None
    if not (100000 < x < 400000 and 2400000 < y < 2900000):
        return None
    lon, lat = twd97.transform(x, y)
    return r6(lat), r6(lon)


def to_int(v):
    try:
        return int(float(v))
    except (TypeError, ValueError):
        return 0


def build_lots(tp_raw, ntpc_raw):
    lots = []
    tp = json.loads(tp_raw.decode("utf-8-sig"))
    for p in tp.get("data", {}).get("park", []):
        m = to_int(p.get("totalmotor"))
        ll = tw97(p.get("tw97x"), p.get("tw97y"))
        if m <= 0 or not ll:
            continue
        lots.append({"lat": ll[0], "lon": ll[1], "n": m, "name": p.get("name", ""), "addr": (p.get("area", "") or "") + (p.get("address", "") or ""),
                     "fee": (p.get("payex", "") or "")[:160], "time": p.get("serviceTime", ""), "city": "臺北市"})
    n_tp = len(lots)
    for r in read_csv(ntpc_raw):
        m = to_int(r.get("TOTALMOTOR"))
        ll = tw97(r.get("TW97X"), r.get("TW97Y"))
        if m <= 0 or not ll:
            continue
        lots.append({"lat": ll[0], "lon": ll[1], "n": m, "name": r.get("NAME", ""), "addr": r.get("ADDRESS", ""),
                     "fee": (r.get("PAYEX", "") or "")[:160], "time": r.get("SERVICETIME", ""), "city": "新北市"})
    log(f"Lots with motorcycle spaces: Taipei {n_tp}, New Taipei {len(lots) - n_tp}")
    return lots


def build_bays(raw):
    """New Taipei motorcycle parking bays. The source has addresses only; coordinates
    come from data/geocache.json (see scripts/geocode_bays.py)."""
    cache_path = os.path.join(os.path.dirname(__file__), "..", "data", "geocache.json")
    cache = json.load(open(cache_path, encoding="utf-8")) if os.path.exists(cache_path) else {}
    out = []
    located = 0
    for r in read_csv(raw):
        n = to_int(r.get("parking_lots1quantity")) + to_int(r.get("parking_lots2quantity"))
        if n <= 0:
            continue
        area = (r.get("area") or "").strip() + "區"
        addr = (r.get("address") or "").strip()
        b = {"area": area, "addr": addr, "n": n}
        g = cache.get(f"{area}|{addr}")
        if g:
            b["lat"], b["lon"], b["prec"] = g
            located += 1
        out.append(b)
    log(f"New Taipei motorcycle bays: {len(out)} ({located} with coordinates)")
    return out


def pack_spots(spots):
    """Compact columnar encoding to keep the JSON small."""
    roads, road_idx = [], {}
    areas, area_idx = [], {}
    fees, fee_idx = [], {}

    def idx(table, index, v):
        if v not in index:
            index[v] = len(table)
            table.append(v)
        return index[v]

    rows = []
    for s in spots:
        rows.append([s["lat"], s["lon"], s["n"], s["cat"], idx(roads, road_idx, s["road"]),
                     idx(areas, area_idx, s["area"]), 0 if s["city"] == "臺北市" else 1,
                     idx(fees, fee_idx, s.get("fee", ""))])
    return {"cats": CATEGORIES, "cities": ["臺北市", "新北市"], "roads": roads, "areas": areas, "fees": fees,
            "cols": ["lat", "lon", "n", "cat", "road", "area", "city", "fee"], "rows": rows}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--cache", help="keep downloads in this directory")
    ap.add_argument("--out", default=os.path.join(os.path.dirname(__file__), "..", "data"))
    a = ap.parse_args()
    if a.cache:
        os.makedirs(a.cache, exist_ok=True)
    os.makedirs(a.out, exist_ok=True)

    tp_spots, tp_total = build_tp_cells(fetch("tp_cells", a.cache))
    nt_spots, nt_total = build_ntpc_cells(fetch("ntpc_cells", a.cache))
    lots = build_lots(fetch("tp_lots", a.cache), fetch("ntpc_lots", a.cache))
    bays = build_bays(fetch("ntpc_bays", a.cache))

    if tp_total < 50000:
        raise SystemExit(f"Sanity check failed: only {tp_total} Taipei motorcycle cells")

    spots = pack_spots(tp_spots + nt_spots)
    now = datetime.now(timezone(timedelta(hours=8))).strftime("%Y-%m-%d %H:%M")
    meta = {"updated": now, "taipei_cells": tp_total, "ntpc_cells": nt_total, "points": len(spots["rows"]),
            "lots": len(lots), "bays": len(bays), "bays_located": sum(1 for b in bays if "lat" in b)}
    spots["meta"] = meta
    with open(os.path.join(a.out, "spots.json"), "w", encoding="utf-8") as f:
        json.dump(spots, f, ensure_ascii=False, separators=(",", ":"))
    with open(os.path.join(a.out, "lots.json"), "w", encoding="utf-8") as f:
        json.dump({"meta": meta, "lots": lots}, f, ensure_ascii=False, separators=(",", ":"))
    with open(os.path.join(a.out, "bays.json"), "w", encoding="utf-8") as f:
        json.dump({"meta": meta, "bays": bays}, f, ensure_ascii=False, separators=(",", ":"))
    log(json.dumps(meta, ensure_ascii=False))


if __name__ == "__main__":
    main()
