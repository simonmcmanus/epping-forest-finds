#!/usr/bin/env python3
"""Produce research-only source subsets, not runtime data or verified unique trees."""
import argparse, collections, csv, hashlib, json, math, re, urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
TOWNS = ('chingford', 'woodford', 'leytonstone', 'wanstead')
BOROUGHS = ('Redbridge', 'Waltham Forest')
API = 'https://www.planning.data.gov.uk/entity.json'
GLA = 'https://data.london.gov.uk/download/2r45m/e62a6a1f-390d-4193-ae32-3aabd9846f36/Borough_tree_list_2025Nov.csv'

def inside(x, y, ring):
    result = False
    j = len(ring) - 1
    for i, (a, b) in enumerate(ring):
        c, d = ring[j]
        if (b > y) != (d > y) and x < (c-a)*(y-b)/(d-b)+a:
            result = not result
        j = i
    return result

def numeric(value):
    try:
        x = float(value)
        return x if math.isfinite(x) else None
    except (TypeError, ValueError):
        return None

def download_json(url):
    with urllib.request.urlopen(url, timeout=90) as resp:
        return json.load(resp)

def planning(dataset):
    url = f'{API}?dataset={dataset}&organisation_entity=366&limit=500'
    rows, seen = [], set()
    expected = None
    while url:
        if url in seen: raise ValueError('pagination loop')
        seen.add(url)
        page = download_json(url)
        if expected is None: expected = page['count']
        rows.extend(page['entities'])
        url = page.get('links', {}).get('next')
        if len(rows) >= expected: break
    if len(rows) != expected or len({r['entity'] for r in rows}) != expected:
        raise ValueError(f'incomplete or duplicate source entities: {dataset}: {len(rows)}/{expected}')
    return rows

def dump(path, value):
    path.write_text(json.dumps(value, indent=2, ensure_ascii=False)+'\n', encoding='utf-8')

def main():
    p = argparse.ArgumentParser()
    p.add_argument('--gla-csv', type=Path, required=True, help=GLA)
    p.add_argument('--towns', type=Path, default=HERE.parents[2]/'data/towns.json')
    p.add_argument('--base-commit', required=True)
    args = p.parse_args()
    doc = json.loads(args.towns.read_text())
    borders = {t['slug']: t['border'] for t in doc['towns'] if t['slug'] in TOWNS}
    assert set(borders)==set(TOWNS)
    bounds = {s:(min(x for x,y in b),min(y for x,y in b),max(x for x,y in b),max(y for x,y in b)) for s,b in borders.items()}
    def memberships(x,y):
        if x is None or y is None: return []
        return [s for s in TOWNS if bounds[s][0]<=x<=bounds[s][2] and bounds[s][1]<=y<=bounds[s][3] and inside(x,y,borders[s])]
    counts=collections.Counter(); boroughs=collections.Counter(); sizes=collections.Counter(); source_ids=collections.Counter(); locations=collections.Counter(); union_rows=0; total=0; invalid=0; overlap=0
    output=HERE/'gla-redbridge-waltham-forest-2025-11.csv'
    with args.gla_csv.open(encoding='utf-8-sig',newline='') as f, output.open('w',encoding='utf-8',newline='') as o:
        reader=csv.DictReader(f); out=csv.DictWriter(o,fieldnames=[*reader.fieldnames,'town_slugs'],lineterminator='\n'); out.writeheader()
        for row in reader:
            total+=1
            if row['borough'] not in BOROUGHS: continue
            boroughs[row['borough']]+=1
            x,y=numeric(row['lon']),numeric(row['lat']); towns=memberships(x,y)
            if x is None or y is None: invalid+=1
            if towns:
                union_rows+=1; overlap+=len(towns)>1; source_ids[row['uniqueid']]+=1
                locations[row['location']]+=1
                for town in towns:
                    counts[town]+=1
                    if row['girth_dbh'].split() and numeric(row['girth_dbh'].split()[0]) is not None: sizes[town]+=1
            out.writerow({**row,'town_slugs':';'.join(towns)})
    tree_rows=planning('tree')
    order_rows=planning('tree-preservation-order')
    keep=('entity','reference','name','entry-date','start-date','end-date','quality','point','geometry','tree-preservation-order','notes')
    # Coordinates and identifiers are sufficient here. Do not republish UPRN/address fields unnecessarily.
    t=[{k:r[k] for k in keep if k in r} for r in tree_rows]
    keep_order=('entity','reference','name','entry-date','start-date','end-date','quality','documentation-url','notes')
    orders=[{k:r[k] for k in keep_order if k in r} for r in order_rows]
    dump(HERE/'waltham-forest-tpo-tree-records.json',t)
    dump(HERE/'waltham-forest-tpo-orders.json',orders)
    protected_counts=collections.Counter(); nonpoint=0; unjoined=0; order_refs={r['reference'] for r in orders}
    for row in t:
        match=re.fullmatch(r'POINT\s*\(\s*([-\d.]+)\s+([-\d.]+)\s*\)',row.get('point',''))
        if not match: nonpoint+=1; continue
        protected_counts.update(memberships(float(match[1]),float(match[2])))
        if row.get('tree-preservation-order') not in order_refs: unjoined+=1
    hashes={x.name:hashlib.file_digest(x.open('rb'),'sha256').hexdigest() for x in [output,HERE/'waltham-forest-tpo-tree-records.json',HERE/'waltham-forest-tpo-orders.json']}
    stats={'base_commit':args.base_commit,'gla':{'source_rows':total,'source_sha256':hashlib.file_digest(args.gla_csv.open('rb'),'sha256').hexdigest(),'borough_rows':dict(boroughs),'invalid_coordinates':invalid,'town_memberships':dict(counts),'town_union_rows':union_rows,'multi_town_rows':overlap,'duplicate_uniqueid_rows_in_town_union':sum(n-1 for n in source_ids.values() if n>1),'missing_uniqueid_rows_in_town_union':source_ids.get('',0),'town_girth_dbh_reported':dict(sizes),'town_union_location_labels':dict(locations)},'planning_data':{'tree_records':len(t),'order_records':len(orders),'tree_records_without_point':nonpoint,'point_rows_without_matching_order_reference':unjoined,'town_memberships':dict(protected_counts)},'output_sha256':hashes}
    dump(HERE/'coverage.json',stats)
    print(json.dumps(stats,indent=2))
if __name__=='__main__': main()
