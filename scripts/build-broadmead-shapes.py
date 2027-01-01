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

# A repeated construction bay is the most recognisable feature in the current
# photographs. These original painted modules deliberately distinguish the
# pale full-height precast fins, recessed balcony voids, white framed windows
# and coloured panels, and the grey almost-blank stair elevations.
FINS = (220,216,204)
FIN_LIGHT = (238,234,221)
FIN_SHADOW = (162,158,151)
BAND = (176,169,164)
PANEL_NEUTRAL = (181,179,174)
PANEL_RED = (176,111,101)
PANEL_BLUE = (142,154,162)
FRAME = (222,222,216)
WINDOW = (103,126,140)
DARK = (64,69,72)
PLINTH = (101,92,89)
H = 252

def module(kind):
    if kind == 'end':
        w = 60
    elif kind == 'notch':
        w = 22
    elif kind == 'balcony':
        w = 34
    else:
        w = 26
    im = Image.new('RGB',(w,H),PANEL_NEUTRAL)
    d = ImageDraw.Draw(im)
    # Eleven repeated dwelling tiers above a taller ground floor, twelve
    # storeys overall. The same count is visible on the named current photos.
    if kind in ('end','notch','blank'):
        d.rectangle((0,0,w-1,227),fill=(174,172,172))
        if kind == 'end':
            # Broad solid end walls, darker central stair panel and two
            # narrow stacks of small square windows, as in the estate views.
            d.rectangle((round(w*.32),0,round(w*.67),228),fill=(119,118,122))
            for f in range(11):
                y=7+f*20
                for frac in (.41,.59):
                    x=round(w*frac)
                    d.rectangle((x-2,y,x+2,y+6),fill=FRAME)
                    d.rectangle((x-1,y+1,x+1,y+4),fill=(83,99,107))
            for y in (79,159):
                d.line((0,y,w,y),fill=(163,161,162))
            d.rectangle((2,0,5,227),fill=FIN_LIGHT)
            d.rectangle((w-6,0,w-3,227),fill=FINS)
        elif kind == 'notch':
            # The exposed wall in the stagger between slabs has one dark
            # strip with narrow windows, not a second glazed frontage.
            d.rectangle((0,0,round(w*.31),228),fill=(114,113,116))
            for f in range(11):
                y=7+f*20
                d.rectangle((2,y,5,y+6),fill=FRAME)
                d.point((3,y+3),fill=(76,90,101))
            d.rectangle((w-5,0,w-2,227),fill=FIN_LIGHT)
        else:
            d.rectangle((0,0,w-1,228),fill=FINS)
            d.line((2,0,2,227),fill=FIN_LIGHT,width=2)
        d.rectangle((0,228,w,251),fill=PLINTH)
    else:
        for floor in range(11):
            y=5+floor*20
            if kind == 'balcony':
                # Deep dark glazed recess and blue-grey/translucent balcony
                # front, with strong pale slab edge, not a flat window grid.
                d.rectangle((4,y,w-5,y+17),fill=DARK)
                d.rectangle((6,y+2,w-7,y+9),fill=(89,110,121))
                d.line((w//2,y+2,w//2,y+9),fill=FRAME,width=1)
                d.rectangle((4,y+10,w-5,y+16),fill=(98,115,124))
                d.line((4,y+10,w-5,y+10),fill=(51,63,70),width=2)
                for x in range(8,w-5,6):
                    d.line((x,y+11,x,y+16),fill=(62,75,84))
                d.line((4,y+17,w-5,y+17),fill=(154,154,150))
            else:
                d.rectangle((4,y,w-5,y+17),fill=BAND)
                d.rectangle((5,y+2,w-6,y+10),fill=FRAME)
                d.rectangle((6,y+3,w-7,y+8),fill=WINDOW)
                d.line((w//2,y+3,w//2,y+8),fill=FRAME,width=1)
                panel = PANEL_NEUTRAL
                if kind == 'window-a' and floor in (1,5,9): panel=PANEL_RED
                if kind == 'window-b' and floor in (2,6,10): panel=PANEL_RED
                if kind == 'window-a' and floor in (3,7): panel=PANEL_BLUE
                if kind == 'window-b' and floor in (0,4,8): panel=PANEL_BLUE
                d.rectangle((5,y+11,w-6,y+16),fill=panel)
            d.line((3,y+18,w-4,y+18),fill=FINS,width=2)
        # Upright full-height fins are a continuous silhouette and should
        # stay legible even when the model is reduced to a few dozen pixels.
        d.rectangle((0,0,3,227),fill=FINS)
        d.line((0,0,0,227),fill=FIN_LIGHT)
        d.rectangle((w-4,0,w-1,227),fill=FINS)
        d.line((w-4,0,w-4,227),fill=FIN_SHADOW)
        # Brown aggregate base with pale pilotis and shadowed recesses,
        # without copying any occupants, signage or interior details.
        d.rectangle((0,227,w,251),fill=PLINTH)
        d.rectangle((6,232,w-6,251),fill=(67,65,65))
        d.rectangle((1,229,4,251),fill=FINS)
        d.rectangle((w-5,229,w-2,251),fill=FINS)
    d.line((0,0,w,0),fill=FIN_LIGHT,width=2)
    d.line((0,226,w,226),fill=(204,198,187),width=2)
    return im

TILES = {kind:module(kind) for kind in ('balcony','window-a','window-b','end','notch','blank')}

def wall_bays(a,b):
    v=b-a; length=float(np.linalg.norm(v))
    if abs(v[0]) < abs(v[1]):
        return [('end' if length>12 else 'notch' if length>5 else 'blank',1)]
    # A short staggered wing has a broad balcony stack at its outer end
    # and two narrower window bays; wider wings repeat the two or three
    # window bays between balcony stacks. This is visible in the Sunset
    # and Coopersale photos. Keep the mapped wall length exactly.
    n=max(1,round(length/3.8))
    if n<=3:
        # Outer end of the smaller wing lies furthest from the plan centre.
        kinds=['balcony']+['window-a','window-b'][:n-1]
        if abs(a[0])<abs(b[0]): kinds=kinds[::-1]
    else:
        kinds=['balcony' if j==0 or j==n-1 or j%3==0 and n>5 else 'window-a' if j%2 else 'window-b' for j in range(n)]
    weights=[1.45 if k=='balcony' else 1 for k in kinds]
    total=sum(weights)
    return list(zip(kinds,[w/total for w in weights]))

def wall_image(a,b,bays):
    w=max(16,round(np.linalg.norm(b-a)*9)); im=Image.new('RGB',(w,H))
    cursor=0.
    for kind,frac in bays:
        start=round(cursor*w); cursor+=frac; end=round(cursor*w)
        if end>start:
            im.paste(TILES[kind].resize((end-start,H),Image.Resampling.LANCZOS),(start,0))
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
    # All elevations use the very same set of modules as the fallback.
    # Share modules in one tiny atlas rather than baking six giant textures.
    atlas=Image.new('RGB',(sum(im.width+4 for im in TILES.values())+8,H+6),(173,172,164))
    rects={}; x=4
    for kind,im in TILES.items():
        atlas.paste(im,(x,3)); rects[kind]=(x,3,im.width,im.height); x+=im.width+4
    faces=[]; paintings=[]
    for i,a in enumerate(local):
        b=local[(i+1)%len(local)]; v=b-a
        bays=wall_bays(a,b)
        pos=[(a[0]/HEIGHT,1,a[1]/HEIGHT),(b[0]/HEIGHT,1,b[1]/HEIGHT),(b[0]/HEIGHT,0,b[1]/HEIGHT),(a[0]/HEIGHT,0,a[1]/HEIGHT)]
        paintings.append((np.array(pos),wall_image(a,b,bays)))
        shade=.97 if b[0]>a[0] else .85 if b[0]<a[0] else .88
        cursor=0.
        for kind,fraction in bays:
            aa=a+v*cursor; cursor+=fraction; bb=a+v*cursor
            x,y,w,h=rects[kind]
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
    save_asset(atlas,DATA/'shaped'/f"{src['id']}.webp",3350,78)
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
