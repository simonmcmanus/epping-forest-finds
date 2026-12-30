#!/usr/bin/env python3
"""Original Tamar Square skyline landmark exterior, from public facade photos.

No photo pixels are copied. The original schematic texture has the distinctive
cream panels and dark fins, green concrete fascia and elevated white pilotis.
"""
from pathlib import Path
import json, math, random
import numpy as np
from PIL import Image, ImageDraw

ROOT=Path(__file__).resolve().parents[1]
ID='tamar-square-tower'
SOURCE=ROOT/'docs/research/tamar-square/footprint.json'
DATA=ROOT/'data/places-map'
SRC=ROOT/'places-map/data'
HEIGHT=39
KX=math.cos(math.radians(51.65))*111200

def load(path): return json.loads(path.read_text())
def save_asset(im,path,max_bytes,quality=82):
    for size in (1,.92,.85,.78,.7,.62):
        img=im.resize(tuple(max(1,round(x*size)) for x in im.size),Image.Resampling.LANCZOS)
        for q in range(quality,24,-8):
            img.save(path,'WEBP',quality=q,method=6,alpha_quality=80)
            if path.stat().st_size<=max_bytes: return
    raise ValueError(f'{path} exceeds {max_bytes} bytes')

def texture():
    # Three cream sandwich panels per run, 11 repeated glazed rows. Grey-blue
    # glass, thin ivory mullions, subtle warm stains and varied reflections.
    w,h=96,352
    im=Image.new('RGB',(w,h),(217,212,187)); d=ImageDraw.Draw(im); rng=random.Random(46)
    for j in range(11):
        y0=round(j*h/11); y1=round((j+1)*h/11)-1
        d.rectangle((1,y0+1,w-2,y1),fill=(218+rng.randint(-6,4),214+rng.randint(-5,4),190+rng.randint(-5,4)))
        for k in range(3):
            x=4+k*31
            d.rectangle((x,y0+4,x+26,y0+20),fill=(243,240,220))
            d.rectangle((x+2,y0+6,x+24,y0+18),fill=(85,111,127))
            if (j+k)%4==0:
                d.rectangle((x+4,y0+7,x+23,y0+14),fill=(143,164,170))
            else:
                d.line((x+4,y0+7,x+22,y0+7),fill=(155,175,186),width=1)
            d.line((x+16,y0+6,x+16,y0+18),fill=(231,232,221))
            d.line((x-2,y0+1,x-2,y1),fill=(176,178,164))
            d.line((x-1,y0+1,x-1,y1),fill=(239,234,209))
        d.line((1,y1,w-1,y1),fill=(177,178,164))
    d.line((0,0,w-1,0),fill=(238,235,220),width=3)
    return im

def material(color,w,h,brick=False):
    im=Image.new('RGB',(w,h),color); d=ImageDraw.Draw(im)
    if brick:
        for y in range(3,h,6):
            d.line((0,y,w,y),fill=(139,114,98),width=1)
            for x in range((y//6)%2*7,w,14): d.line((x,y,x,y+5),fill=(135,108,94))
    else:
        d.line((0,0,w-1,0),fill=tuple(min(255,n+14) for n in color))
        d.line((w-1,0,w-1,h-1),fill=tuple(max(0,n-14) for n in color))
    return im

def plan(source):
    points=np.array(source['footprint']); center=points.mean(0)
    edge=(points[1]-points[0])*[KX,-111200]
    length=np.linalg.norm(edge)
    heading=math.atan2(-edge[1],edge[0]); heading=(heading+math.pi/2)%math.pi-math.pi/2
    c,s=math.cos(heading),math.sin(heading)
    coords=(points-center)*[KX,-111200]@np.array([[c,s],[-s,c]])
    return center, np.ptp(coords,axis=0), math.degrees(heading)

class Model:
    def __init__(self):
        self.tiles={'windows':texture(),'fin':material((114,98,87),18,80,True),'green':material((137,170,161),48,20),'cream':material((207,206,184),38,32),'brick':material((139,84,72),64,40,True),'roof':material((130,130,120),32,32),'shadow':material((91,101,93),16,16)}
        self.atlas=Image.new('RGB',(256,360),(130,130,120)); self.rects={}
        x,y=3,3
        for k,im in self.tiles.items():
            if k=='windows':
                at=(3,3)
                x=104; y=3
            else:
                at=(x,y); y+=im.height+4
            self.atlas.paste(im,at); self.rects[k]=(*at,*im.size)
        self.faces=[]; self.paint=[]
    def face(self,coords,tile,shade=1):
        a,b,w,h=self.rects[tile]; uv=[(a,b),(a+w-1,b),(a+w-1,b+h-1),(a,b+h-1)]
        self.faces.append([shade]+[round(float(v),6) for xyz,u in zip(coords,uv) for v in (*(np.array(xyz)/HEIGHT),u[0]/self.atlas.width,u[1]/self.atlas.height)])
        self.paint.append((np.array(coords)/HEIGHT,self.tiles[tile],shade))
    def wall(self,a,b,ylo,yhi,tile,shade=1):
        self.face([(a[0],yhi,a[1]),(b[0],yhi,b[1]),(b[0],ylo,b[1]),(a[0],ylo,a[1])],tile,shade)
    def box(self,x1,x2,z1,z2,y1,y2,wall,top=None):
        corners=[(x1,z1),(x2,z1),(x2,z2),(x1,z2)]
        for i,a in enumerate(corners): self.wall(a,corners[(i+1)%4],y1,y2,wall,(.88,.94,1,.84)[i])
        self.face([(x1,y2,z1),(x2,y2,z1),(x2,y2,z2),(x1,y2,z2)],top or wall,.98)
    def painted(self,heading,w,d):
        # Render the exact same facades into a clean transparent illustration.
        # Supersampling keeps small-size edges smooth.
        yaw,pitch=map(math.radians,(heading-32,16)); camera=np.array([math.sin(yaw)*math.cos(pitch),math.sin(pitch),math.cos(yaw)*math.cos(pitch)])
        sx=np.array([math.cos(yaw),0,-math.sin(yaw)]); sy=np.cross(camera,sx); matrix=np.array([sx,-sy,camera]).T
        project=lambda xyz:np.array(xyz)@matrix
        allp=project([(x/HEIGHT,y/HEIGHT,z/HEIGHT) for x in (-w/2,w/2) for z in (-d/2,d/2) for y in (0,HEIGHT)])
        lo,hi=allp.min(0),allp.max(0); dims=hi-lo; scale=560/max(dims[:2]); offset=np.array([8,8])-lo[:2]*scale
        canvas=Image.new('RGBA',tuple((np.ceil(dims[:2]*scale)+16).astype(int)))
        layers=[]
        for xyz,im,shade in self.paint:
            p=project(xyz); pts=p[:,:2]*scale+offset
            system=np.array([[pts[0,0],pts[0,1],1],[pts[1,0],pts[1,1],1],[pts[3,0],pts[3,1],1]])
            if abs(np.linalg.det(system))<1e-6: continue
            coeff=np.linalg.solve(system,np.array([[0,0],[im.width-1,0],[0,im.height-1]]))
            layer=im.point(lambda a:round(a*shade)).convert('RGBA').transform(canvas.size,Image.Transform.AFFINE,tuple(coeff.T.flat),Image.Resampling.BICUBIC)
            mask=Image.new('L',canvas.size); ImageDraw.Draw(mask).polygon([tuple(x) for x in pts],fill=255); layer.putalpha(mask)
            layers.append((p[:,2].mean(),layer))
        for _,layer in sorted(layers,key=lambda l:l[0]): canvas.alpha_composite(layer)
        return canvas.crop(canvas.getchannel('A').getbbox())

def create(source):
    centre,dimensions,heading=plan(source); wide,deep=dimensions; m=Model()
    # Elevated tower: cream-panelled upper 11 residential rows on a green
    # concrete transfer beam, with white columns over a modest brick core.
    x,z=wide/2,deep/2
    m.box(-x*.73,x*.73,-z*.70,z*.70,0,4.0,'brick','shadow')
    # White pilotis around the visible exterior; no interior/access detail.
    for xx in (-x+.65,0,x-.65):
        for zz in (-z+.65,z-.65): m.box(xx-.38,xx+.38,zz-.38,zz+.38,0,5,'cream')
    for zz in (-z*.35,z*.35):
        for xx in (-x+.65,x-.65): m.box(xx-.38,xx+.38,zz-.38,zz+.38,0,5,'cream')
    m.box(-x,x,-z,z,5,6.2,'green','shadow')
    corners=[np.array(p) for p in [(-x,-z),(x,-z),(x,z),(-x,z)]]
    # Strong vertical dark masonry returns split each face into three vertical
    # cream runs. Their slight set-back makes the silhouette architectural.
    for side,a in enumerate(corners):
        b=corners[(side+1)%4]; v=b-a; shade=(.87,.95,1,.86)[side]
        edges=[0,.075,.32,.365,.635,.68,.925,1]
        for j,(start,end) in enumerate(zip(edges,edges[1:])):
            aa=a+v*start; bb=a+v*end
            if j%2==0: m.wall(aa,bb,6.2,HEIGHT,'fin',shade)
            else:
                normal=np.array([-v[1],v[0]])/np.linalg.norm(v); inset=.32
                sa=aa+normal*inset; sb=bb+normal*inset
                m.wall(aa,sa,6.2,HEIGHT,'fin',shade*.88)
                m.wall(sa,sb,6.2,HEIGHT,'windows',shade)
                m.wall(sb,bb,6.2,HEIGHT,'fin',shade*.95)
    m.face([(-x,HEIGHT,-z),(x,HEIGHT,-z),(x,HEIGHT,z),(-x,HEIGHT,z)],'roof',1)
    # Narrow parapet emphasises the flat roofline without inventing plant.
    canvas=m.painted(heading,wide,deep)
    for folder,side,cap in [('local',144,2500),('close/local',320,8500)]:
        im=canvas.copy(); im.thumbnail((side,side),Image.Resampling.LANCZOS); save_asset(im,DATA/folder/f'{ID}.webp',cap)
    icon=canvas.copy(); icon.thumbnail((192,192),Image.Resampling.LANCZOS); save_asset(icon,ROOT/'data/icons/places'/f'{ID}.webp',6800)
    save_asset(m.atlas,DATA/'shaped'/f'{ID}.webp',8500)
    return centre,wide,deep,heading,m.faces,canvas

def append_entry(path,key,row,close,prefix):
    old=path.read_text().rstrip(); lines=old.splitlines(); keystr='"'+key+'"'
    # Our own row is compact and unique. Preserve every pre-existing byte.
    for i,line in enumerate(lines):
        if (keystr+':' in line if close=='}' else ('"id":"'+key+'"') in line):
            lines[i]=prefix+row+(',' if line.endswith(',') else '')
            path.write_text('\n'.join(lines)+'\n'); json.loads(path.read_text()); return
    end=old.rfind(close); head=old[:end].rstrip(); tail=old[end:]
    path.write_text(head+',\n'+prefix+row+'\n'+('  ' if path.name in ('buildings.json','local-landmarks-misc.geojson') else '')+tail+'\n'); json.loads(path.read_text())

def main():
    source=load(SOURCE); centre,wide,deep,heading,faces,pic=create(source); lon,lat=(round(float(v),8) for v in centre)
    compact=lambda x:json.dumps(x,separators=(',',':'),ensure_ascii=False)
    shape={'wide':round(wide/HEIGHT,6),'high':1,'deep':round(deep/HEIGHT,6),'size':.82,'heading':round(heading,3),'faces':faces}
    local={'id':ID,'t':'woodford','n':'Tamar Square tower','x':lon,'y':lat,'k':'tower','high':2.15,'link':'/nearby#place=id:manual/'+ID,'a':round(pic.width/pic.height,3),'replaceFootprint':True,'shapeClose':True}
    sx,sy=(lon-.035)*math.cos(math.radians(51.65))*1000,(51.64-lat)*1000
    spot=[round(sx,6),round(sy,6),.45,0,0,0,round(HEIGHT/111.2,6)]
    build={'id':ID,'name':'Tamar Square tower','scale':1,'eastMetres':0,'northMetres':0,'settled':.45,'realWidthMetres':round(wide,3),'sizes':{'zoomedOut':.85,'closeUp':1.15,'pointed':1.05},'bounce':.45,'surveyedSpot':spot}
    place_id='manual/'+ID
    place={'id':place_id,'osmType':'manual','osmId':None,'name':'Tamar Square tower','category':'building','categoryLabel':'Building','amenity':None,'shop':None,'highway':None,'tourism':None,'historic':None,'railway':None,'barrier':None,'entrance':None,'heritage':None,'website':'https://www.redbridge.gov.uk/media/10519/lbr-2753-redbridge-characterisation-study-june-14-pt3.pdf','phone':None,'address':'Tamar Square, Woodford Green','description':'A distinctive late-twentieth-century residential tower rising above the Tamar Square estate near Woodford station. Private homes, not a visitor attraction.','access':'private'}
    feature={'type':'Feature','id':place_id,'geometry':{'type':'Point','coordinates':[lon,lat]},'properties':place}
    append_entry(SRC/'shapes.json',ID,compact(ID)+': '+compact(shape),'}',' ')
    append_entry(SRC/'locals.json',ID,compact(local),']',' ')
    append_entry(SRC/'spots.json',ID,compact(ID)+': '+compact(spot),'}','  ')
    append_entry(DATA/'buildings.json',ID,compact(build),']','    ')
    append_entry(ROOT/'data/local-landmarks-misc.geojson',place_id,compact(feature),']','    ')
    print(f'{ID}: {wide:.2f}×{deep:.2f}m, heading {heading:.2f}°, {len(faces)} faces')
    pic.save('/tmp/tamar-square-portrait.png')
if __name__=='__main__':main()
