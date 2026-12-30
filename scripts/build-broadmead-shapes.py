#!/usr/bin/env python3
"""Generate original 3D estate block meshes and compact painted fallbacks.

The geometry uses the mapped staggered footprints, and the original textures
depict the photographed exterior concrete bays and recessed balconies.
"""
from pathlib import Path
import json, math
import numpy as np
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / 'data/places-map'
SOURCES = ROOT / 'docs/research/broadmead-flats/footprints.json'
SHAPES = ROOT / 'places-map/data/shapes.json'
LOCALS = ROOT / 'places-map/data/locals.json'
BUILDINGS = DATA / 'buildings.json'
SPOTS = ROOT / 'places-map/data/spots.json'
HEIGHT = 36  # 12 levels × estimated 3m floor to floor
KX = math.cos(math.radians(51.65)) * 111200

def load(path): return json.loads(path.read_text())

def geometry(src):
    coords = np.array(src['footprint'])
    centre = coords.mean(0)
    ground = (coords-centre) * [KX, -111200]
    vectors = np.roll(ground,-1,axis=0)-ground
    edge = vectors[np.argmax(np.linalg.norm(vectors,axis=1))]
    theta = math.atan2(-edge[1],edge[0])
    # x along the long elevation; front faces south/southwest, as appropriate.
    if theta > math.pi/2: theta -= math.pi
    if theta < -math.pi/2: theta += math.pi
    c,s = math.cos(theta),math.sin(theta)
    local = ground @ np.array([[c,s],[-s,c]])
    mid = (local.max(0) + local.min(0))/2
    centre += (mid @ np.array([[c,-s],[s,c]])) / [KX,-111200]
    local -= mid
    if np.sum(local[:,0]*np.roll(local[:,1],-1)-local[:,1]*np.roll(local[:,0],-1)) < 0:
        local = local[::-1]
    return centre,local,math.degrees(theta)

def facade(length, long_side, reverse=False):
    # Original repeated modules, not photo pixels; photographed bays and stairs.
    w=max(16,round(length*7)); h=252
    im=Image.new('RGB',(w,h),(180,179,169)); d=ImageDraw.Draw(im)
    if long_side:
        bays=max(1,round(length/3.8))
        for j in range(bays):
            a,b=round(j*w/bays),round((j+1)*w/bays)
            for floor in range(11):
                y=4+floor*20
                balcony=(j+(1 if reverse else 0))%3==0
                d.rectangle((a+2,y,b-2,y+18),fill=(121,124,120) if balcony else (154,158,151))
                if balcony:
                    d.rectangle((a+3,y+2,b-3,y+13),fill=(72,79,79))
                    d.line((a+3,y+9,b-3,y+9),fill=(164,169,165),width=1)
                    d.rectangle((a+3,y+13,b-3,y+17),fill=(106,110,107))
                else:
                    d.rectangle((a+3,y+3,b-3,y+11),fill=(85,105,111))
                    d.line(((a+b)//2,y+3,(a+b)//2,y+11),fill=(201,203,192))
                    d.rectangle((a+3,y+12,b-3,y+17),fill=(131,137,133) if (floor+j)%4 else (158,135,116))
                d.line((a,y+18,b,y+18),fill=(212,211,198),width=2)
            d.line((a,0,a,225),fill=(207,207,194),width=3)
        d.rectangle((0,227,w,251),fill=(141,145,139))
        for x in range(3,w,max(10,round(w/max(1,bays)))):
            d.rectangle((x+2,230,min(x+10,w-1),249),fill=(80,92,92))
            d.rectangle((x,227,x+2,251),fill=(206,205,191))
    else:
        d.rectangle((round(w*.32),0,round(w*.65),225),fill=(125,130,126))
        for f in range(11):
            y=6+20*f
            d.rectangle((round(w*.44),y,round(w*.56),y+9),fill=(75,91,96))
            d.line((0,y+14,w,y+14),fill=(163,164,155))
        d.rectangle((0,227,w,251),fill=(157,158,149))
    d.line((0,0,w,0),fill=(217,215,201),width=4)
    d.line((0,225,w,225),fill=(213,212,199),width=3)
    return im

def triangle_indices(poly):
    # Clip convex ears of this small, simple concave OSM footprint (2 stepped slabs).
    inds=list(range(len(poly))); out=[]
    cross=lambda a,b,c: float((b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]))
    def contains(p,a,b,c):
        return min(cross(a,b,p),cross(b,c,p),cross(c,a,p)) >= -1e-8
    while len(inds)>3:
        for j,i in enumerate(inds):
            a,b,c=inds[j-1],i,inds[(j+1)%len(inds)]
            if cross(poly[a],poly[b],poly[c]) <= 1e-6: continue
            if any(contains(poly[q],poly[a],poly[b],poly[c]) for q in inds if q not in (a,b,c)): continue
            out.append([a,b,c]); inds.pop(j); break
        else: raise ValueError('Cannot triangulate footprint')
    return out+[inds]

def save_asset(im,path,max_bytes,quality=80):
    for shrink in (1,.9,.8,.7):
        img=im.resize(tuple(round(x*shrink) for x in im.size),Image.Resampling.LANCZOS)
        for q in [quality,quality-10,quality-20,quality-30,quality-40,quality-50]:
            img.save(path,'WEBP', quality=max(25,q), method=6,alpha_quality=70)
            if path.stat().st_size <= max_bytes: return
    raise ValueError(f'{path} is over {max_bytes} bytes')

def create(src):
    centre,local,heading=geometry(src)
    wide,deep=np.ptp(local,axis=0)/HEIGHT
    walls=[]
    for i,a in enumerate(local):
        b=local[(i+1)%len(local)]; v=b-a
        im=facade(np.linalg.norm(v),abs(v[0])>abs(v[1]),b[0]<a[0])
        walls.append((a,b,im))
    # The same three original modules repeat around each block: the full-height
    # balcony bay, window bay and stairwell end. Sharing tiles within each atlas
    # keeps exterior detail sharp and the map's texture download small.
    tiles=[facade(3.8,True),facade(3.8,True,True),facade(4,False)]
    atlas=Image.new('RGB',(sum(im.width+4 for im in tiles)+8,258),(173,172,164))
    rects=[]; x=4
    for im in tiles:
        atlas.paste(im,(x,3)); rects.append((x,3,im.width,im.height)); x+=im.width+4
    faces=[]; paintings=[]
    for a,b,im in walls:
        v=b-a; long_side=abs(v[0])>abs(v[1]); bays=max(1,round(np.linalg.norm(v)/3.8)) if long_side else 1
        pos=[(a[0]/HEIGHT,1,a[1]/HEIGHT),(b[0]/HEIGHT,1,b[1]/HEIGHT),(b[0]/HEIGHT,0,b[1]/HEIGHT),(a[0]/HEIGHT,0,a[1]/HEIGHT)]
        paintings.append((np.array(pos),im))
        shade=.97 if b[0]>a[0] else .85 if b[0]<a[0] else .88
        for i in range(bays):
            aa=a+v*i/bays; bb=a+v*(i+1)/bays
            tile=2 if not long_side else 0 if (i+(b[0]<a[0]))%3==0 else 1
            x,y,w,h=rects[tile]
            uv=[(x,y),(x+w-1,y),(x+w-1,y+h-1),(x,y+h-1)]
            pos=[(aa[0]/HEIGHT,1,aa[1]/HEIGHT),(bb[0]/HEIGHT,1,bb[1]/HEIGHT),(bb[0]/HEIGHT,0,bb[1]/HEIGHT),(aa[0]/HEIGHT,0,aa[1]/HEIGHT)]
            faces.append([shade]+[round(float(v),5) for xyz,t in zip(pos,uv) for v in (*xyz,t[0]/atlas.width,t[1]/atlas.height)])
    for tri in triangle_indices(local):
        xyz=[(local[i,0]/HEIGHT,1,local[i,1]/HEIGHT) for i in tri]
        uv=(1/atlas.width,1/atlas.height)
        faces.append([.95]+[round(float(v),5) for p in xyz for v in (*p,*uv)])
    # Painted fallback: orthographic project of the very same geometry and facade.
    yaw,pitch=map(math.radians,(heading-32,26))
    direction=np.array([math.sin(yaw)*math.cos(pitch),math.sin(pitch),math.cos(yaw)*math.cos(pitch)])
    screenx=np.array([math.cos(yaw),0,-math.sin(yaw)]); screeny=np.cross(direction,screenx)
    vectors=np.array([screenx,-screeny,direction]).T
    project=lambda pts:np.array(pts)@vectors
    allp=project([(a/HEIGHT,h,b/HEIGHT) for a,b in local for h in (0,1)])
    low,high=allp.min(0),allp.max(0); dims=high-low
    scale=440/max(dims[:2]); offset=np.array([12,12])-low[:2]*scale
    canvas=Image.new('RGBA',tuple((np.ceil(dims[:2]*scale)+24).astype(int)))
    painting=[]
    for coords,img in paintings:
        p=project(coords)
        # Back faces are hidden by the painter's algorithm after depth sort.
        pts=p[:,:2]*scale+offset
        # Map output canvas coordinates to source texture coordinates.
        system=np.array([[pts[0,0],pts[0,1],1],[pts[1,0],pts[1,1],1],[pts[3,0],pts[3,1],1]])
        coeff=np.linalg.solve(system,np.array([[0,0],[img.width-1,0],[0,img.height-1]]))
        layer=img.convert('RGBA').transform(canvas.size,Image.Transform.AFFINE,tuple(coeff.T.flat),Image.Resampling.BICUBIC)
        mask=Image.new('L',canvas.size); ImageDraw.Draw(mask).polygon([tuple(x) for x in pts],fill=255)
        layer.putalpha(mask); painting.append((p[:,2].mean(),layer))
    roofpts=project([(a/HEIGHT,1,b/HEIGHT) for a,b in local])
    roof=Image.new('RGBA',canvas.size)
    ImageDraw.Draw(roof).polygon([tuple(x) for x in roofpts[:,:2]*scale+offset],fill=(169,169,158,255),outline=(211,209,192,255),width=2)
    painting.append((roofpts[:,2].mean(),roof))
    for _,layer in sorted(painting,key=lambda o:o[0]):canvas.alpha_composite(layer)
    canvas=canvas.crop(canvas.getchannel('A').getbbox())
    for folder,side,cap in [('local',144,2100),('close/local',320,7000)]:
        img=canvas.copy(); img.thumbnail((side,side),Image.Resampling.LANCZOS)
        save_asset(img,DATA/folder/f"{src['id']}.webp",cap,78)
    icon=canvas.copy();icon=icon.resize(tuple(round(x*192/max(icon.size)) for x in icon.size),Image.Resampling.LANCZOS)
    save_asset(icon,ROOT/'data/icons/places'/f"{src['id']}.webp",8704,78)
    save_asset(atlas,DATA/'shaped'/f"{src['id']}.webp",4000,78)
    return centre,wide,deep,heading,faces,canvas

def main():
    shapes=load(SHAPES); locals=load(LOCALS); buildings=load(BUILDINGS); spots=load(SPOTS)
    ids={src['id'] for src in load(SOURCES)}
    locals=[x for x in locals if x['id'] not in ids]
    buildings['buildings']=[x for x in buildings['buildings'] if x['id'] not in ids]
    miscfile=ROOT/'data/local-landmarks-misc.geojson'; misc=load(miscfile)
    misc['features']=[f for f in misc['features'] if f['id'] not in {'manual/'+id for id in ids}]
    for src in load(SOURCES):
        id=src['id']; centre,wide,deep,heading,faces,pic=create(src)
        lon,lat=(round(float(x),8) for x in centre)
        shapes[id]={'wide':round(wide,5),'high':1,'deep':round(deep,5),'size':.82,'heading':round(heading,3),'faces':faces}
        locals.append({'id':id,'t':'woodford','n':src['name']+' (Broadmead flats)','x':lon,'y':lat,'k':'tower','high':2.15,'link':'/nearby#place=id:manual/'+id,'a':round(pic.width/pic.height,3),'replaceFootprint':True})
        buildings['buildings'].append({'id':id,'name':src['name']+' (Broadmead flats)','scale':1,'eastMetres':0,'northMetres':0,'settled':.45,'realWidthMetres':round(wide*HEIGHT,3),'sizes':{'zoomedOut':.85,'closeUp':1.15,'pointed':1.05},'bounce':.45})
        # Move only the exaggerated model away from the drawn wider roads at
        # overview; the actual pin and street-level footprint stay surveyed.
        x,y=(lon-.035)*math.cos(math.radians(51.65))*1000,(51.64-lat)*1000
        holds = {
            'broadmead-blenheim-court': (-.354,-.354,-1.061,-1.061,4),
            'broadmead-lambourne-court': (-.278,.416,-.556,.831,4),
            'broadmead-sunset-court': (.278,-.416,.833,-1.247,4),
            'broadmead-elizabeth-court': (0,0,-.188,.464,1),
            'broadmead-liston-way': (0,0,-.188,.464,1),
        }
        by=holds.get(id,(0,0))
        spots[id]=[round(x,6),round(y,6),.45,0,*by[:2],round(HEIGHT/111.2,6),*by[2:]]
        buildings['buildings'][-1]['surveyedSpot']=spots[id]
        place={'id':'manual/'+id,'osmType':'manual','osmId':None,'name':src['name']+' (Broadmead flats)','category':'building','categoryLabel':'Building','amenity':None,'shop':None,'highway':None,'tourism':None,'historic':None,'railway':None,'barrier':None,'entrance':None,'heritage':None,'website':'https://www.towerblock.eca.ed.ac.uk/node/56628.html','phone':None,'address':'Orchard Estate, Woodford','description':'One of the six 12-storey residential blocks on the Orchard Estate, originally the Broadmead Estate. Private homes, not a visitor attraction.','access':'private'}
        misc['features'].append({'type':'Feature','id':'manual/'+id,'geometry':{'type':'Point','coordinates':[lon,lat]},'properties':place})
        print(id,lon,lat,round(wide*HEIGHT,1),round(deep*HEIGHT,1),round(heading,1),len(faces))
    # Rebuild only this estate's one-line rows, so unrelated landmarks and
    # versioned artwork keep their exact source formatting and order.
    def replace_own(path, desired, identify, render, close):
        text=path.read_text().rstrip()
        lines=text.splitlines()
        seen=set()
        for i,line in enumerate(lines):
            key=identify(line)
            if key in desired:
                seen.add(key)
                lines[i]=render(key,desired[key])+(',' if line.rstrip().endswith(',') else '')
        text='\n'.join(lines)
        missing=[k for k in desired if k not in seen]
        if missing:
            end=text.rfind(close)
            text=text[:end].rstrip()+',\n'+',\n'.join(render(k,desired[k]) for k in missing)+'\n'+text[end:]
        json.loads(text)
        path.write_text(text+'\n')
    def shape_id(line):
        line=line.lstrip()
        return line.split('\"',2)[1] if line.startswith('\"') else None
    def local_id(line):
        try: return json.loads(line.strip().rstrip(',')).get('id')
        except (ValueError, AttributeError): return None
    replace_own(SHAPES,{k:v for k,v in sorted(shapes.items()) if k in ids},shape_id,lambda k,v:' '+json.dumps(k)+': '+json.dumps(v,separators=(',',':')),'}')
    replace_own(LOCALS,{v['id']:v for v in locals if v['id'] in ids},local_id,lambda k,v:' '+json.dumps(v,ensure_ascii=False,separators=(',',':')),']')
    # preserve existing human formatting: append just the new records.
    def keep_lines(path,key,new):
        # entries in these files are one-line JSON, but previous hand additions
        # vary formatting: only change the new suffix instead of rewriting old.
        text=path.read_text().rstrip()
        index=text.rfind(']' if key=='buildings' else '}')
        rows='\n'+',\n'.join('    '+json.dumps(v,ensure_ascii=False,separators=(',',':')) if key=='buildings' else '  '+json.dumps(k)+': '+json.dumps(v,separators=(',',':')) for k,v in new)+'\n'
        body=text[:index].rstrip()
        path.write_text(body+','+rows+('  ' if key=='buildings' else '')+text[index:]+'\n')
    if not any(id in BUILDINGS.read_text() for id in ids):
        keep_lines(BUILDINGS,'buildings',[(x['id'],x) for x in buildings['buildings'] if x['id'] in ids])
    else:
        # Re-running geometry generator does not undo owner edits.
        pass
    if not any(id in SPOTS.read_text() for id in ids):
        keep_lines(SPOTS,'spots',[(id,spots[id]) for id in sorted(ids)])
    if not any(id in miscfile.read_text() for id in ids):
        text=miscfile.read_text(); end=text.rfind(']')
        new=[f for f in misc['features'] if f['id'] in {'manual/'+id for id in ids}]
        miscfile.write_text(text[:end].rstrip()+',\n'+',\n'.join('    '+json.dumps(f,ensure_ascii=False,separators=(',',':')) for f in new)+'\n  '+text[end:])
if __name__=='__main__':main()
