#!/usr/bin/env python3
"""Rebuild Brisbane Road's public football-ground mesh from original elevation PNGs.
Four real stand ranges from shipped OSM footprint and pitch survey. Private corner
apartment blocks intentionally excluded. The grass/markings are procedural,
not an externally reproduced image. Pillow required. Run after replacing PNGs.
"""
import argparse,io,json,math
from pathlib import Path
from PIL import Image,ImageDraw
ID='historic-leyton-orient-stadium'
parser=argparse.ArgumentParser();parser.add_argument('--root',type=Path,default=Path(__file__).resolve().parent.parent);parser.add_argument('--shape-only',action='store_true');args=parser.parse_args();ROOT=args.root
src=ROOT/'assets/towns/landmarks'
def crop(v,rect):return Image.open(src/f'{ID}-{v}.png').convert('RGBA').crop(rect)
tiles={
 'west':crop('front',(30,424,482,479)),
 'brick':crop('side',(116,446,396,479)),
 'greyroof':crop('back',(56,419,191,431)),
 'whiteroof':crop('front',(62,406,452,418)),
 'seats':crop('back',(42,450,469,479)),
 'sign':crop('back',(203,420,309,437)),
 'post':crop('front',(25,428,34,466)),
 'roofunder':crop('back',(40,437,468,448)),
 'concrete':crop('side',(121,472,145,478)),
}
# Documented pitch 99.3x67m; stripe and white lines correspond to an orthographic
# rectangular football field, not any published aerial photograph.
pw,ph=268,398
pitch=Image.new('RGBA',(pw,ph),(69,133,62,255));draw=ImageDraw.Draw(pitch)
for i in range(10):
 y0=round(i*ph/10);y1=round((i+1)*ph/10);draw.rectangle((0,y0,pw,y1),fill=(73,137,62,255) if i%2==0 else (86,151,71,255))
def xy(x,z):return ((x+33.5)*pw/67,(z+49.65)*ph/99.3)
def line(pts,w=2):draw.line([xy(*v) for v in pts],fill=(231,239,215,255),width=w)
line([(-32.9,-49),(32.9,-49),(32.9,49),(-32.9,49),(-32.9,-49)])
line([(-32.9,0),(32.9,0)])
r=9.15;draw.ellipse((*xy(-r,-r),*xy(r,r)),outline=(231,239,215,255),width=2);draw.ellipse((*xy(-.25,-.25),*xy(.25,.25)),fill='white')
for s in [-1,1]:
 line([(-20.16,49*s),(-20.16,33*s),(20.16,33*s),(20.16,49*s)])
 line([(-9.16,49*s),(-9.16,43.5*s),(9.16,43.5*s),(9.16,49*s)])
 xx,yy=xy(0,38*s);draw.ellipse((xx-1,yy-1,xx+1,yy+1),fill='white')
 # penalty arc visible only outside large area
 box=(*xy(-9.15,38*s-9.15),*xy(9.15,38*s+9.15))
 draw.arc(box,30 if s==-1 else 210,150 if s==-1 else 330,fill=(231,239,215,255),width=2)
tiles['pitch']=pitch
tiles['margin']=Image.new('RGBA',(8,8),(74,135,62,255))
# Pack independent opaque architectural texture tiles across a compact atlas.
atlas=Image.new('RGBA',(1024,512));rect={};x=y=row=0
for k,im in sorted(tiles.items(),key=lambda item:item[1].height,reverse=True):
 if x+im.width>1024:x=0;y+=row+2;row=0
 if y+im.height>512:raise RuntimeError('atlas overflow')
 atlas.paste(im,(x,y));rect[k]=(x,y,im.width,im.height)
 x+=im.width+2;row=max(row,im.height)
edge=y+row;atlas=atlas.crop((0,0,1024,edge));W,H=atlas.size
def uv(k,q):
 x,y,w,h=rect[k];return [(x+.5+(w-1)*q[0])/W,(y+.5+(h-1)*q[1])/H]
# Physical metres, relative to surveyed public pitch centre. x+ east stand,
# z+ south stand. Heading 28.8° matches measured 99.3×67m pitch orientation.
HEIGHT=19;faces=[]
def add(points,k,tone=1,qs=None):
 if qs is None:qs=[[0,0],[1,0],[1,1],[0,1]]
 faces.append([tone]+[round(v,5) for p,q in zip(points,qs) for v in (*[n/HEIGHT for n in p],*uv(k,q))])
def vert(x,z,h):return [x,h,z]
def box(x0,x1,z0,z1,foot,top,k,roof=None):
 add([vert(x0,z1,top),vert(x1,z1,top),vert(x1,z1,foot),vert(x0,z1,foot)],k,1)
 add([vert(x1,z1,top),vert(x1,z0,top),vert(x1,z0,foot),vert(x1,z1,foot)],k,.86)
 add([vert(x1,z0,top),vert(x0,z0,top),vert(x0,z0,foot),vert(x1,z0,foot)],k,.92)
 add([vert(x0,z0,top),vert(x0,z1,top),vert(x0,z1,foot),vert(x0,z0,foot)],k,.86)
 if roof:add([vert(x0,z0,top),vert(x1,z0,top),vert(x1,z1,top),vert(x0,z1,top)],roof,1)
def stand(axis,near,far,lo,hi,seatheight,wallheight,roofheight,cover,facade,roof,sign=False):
 # maps u across seating depth, v along length; points defined in real metres.
 def at(u,v,h):return vert(u,v,h) if axis=='x' else vert(v,u,h)
 signum=math.copysign(1,far-near)
 # raked terraces; lower public pitch-facing edge is visible beneath canopy.
 add([at(far,lo,seatheight),at(far,hi,seatheight),at(near,hi,.8),at(near,lo,.8)],'seats',1)
 for end in [lo,hi]:add([at(far,end,seatheight),at(near,end,.8),at(near,end,0),at(far,end,0)],'brick',.88)
 # true exterior wall, not residential corner blocks
 add([at(far,hi,wallheight),at(far,lo,wallheight),at(far,lo,0),at(far,hi,0)],facade,1 if facade=='west' else .92)
 # modest inner concrete wall / lower terrace
 add([at(near,lo,.8),at(near,hi,.8),at(near,hi,0),at(near,lo,0)],'concrete',.9)
 # sloping roof canopy covering part of stands, leave red pitch-facing terrace legible.
 # canopy height drops at the public inner eave.
 roofnear=near+signum*(abs(far-near)*(1-cover));rooflow=roofheight-1.3
 add([at(far,lo,roofheight),at(far,hi,roofheight),at(roofnear,hi,rooflow),at(roofnear,lo,rooflow)],roof,1)
 add([at(roofnear,lo,rooflow-.15),at(roofnear,hi,rooflow-.15),at(far,hi,roofheight-.15),at(far,lo,roofheight-.15)],'roofunder',.75)
 # thin eave/fascia
 add([at(roofnear,hi,rooflow),at(roofnear,lo,rooflow),at(roofnear,lo,rooflow-.32),at(roofnear,hi,rooflow-.32)],'post',.9)
 # supporting posts at interval on the inboard edge
 for i in range(5):
  v=lo+(hi-lo)*(i+.5)/5
  if axis=='x':box(roofnear-.13,roofnear+.13,v-.13,v+.13,.8,rooflow,'post')
  else:box(v-.13,v+.13,roofnear-.13,roofnear+.13,.8,rooflow,'post')
 if sign:
  mid=(lo+hi)/2
  add([at(roofnear-signum*.08,mid-8,rooflow+1.05),at(roofnear-signum*.08,mid+8,rooflow+1.05),at(roofnear-signum*.08,mid+8,rooflow-.4),at(roofnear-signum*.08,mid-8,rooflow-.4)],'sign',1)
# Green playing surface, independent of normal map generic ground texture and attached to stadium.
add([vert(-37,-51,.04),vert(37,-51,.04),vert(37,51,.04),vert(-37,51,.04)],'margin',1)
add([vert(-33.5,-49.65,.08),vert(33.5,-49.65,.08),vert(33.5,49.65,.08),vert(-33.5,49.65,.08)],'pitch',1)
# Exact four public stand footprint ranges; no corner buildings.
stand('x',-40.3,-67.3,-47.1,48.3,8.6,14.4,15.2,.82,'west','whiteroof')
stand('x',39.1,61.3,-46.9,45.5,7.0,9.9,10.7,.82,'brick','greyroof',True)
stand('z',-51.1,-63.6,-33.6,31.1,5.4,8.0,9.1,.78,'brick','whiteroof')
stand('z',53.1,67,-35.5,30.9,6.2,8.6,9.7,.8,'brick','whiteroof')
# Stadium-owned corner floodlights (not residences), slim poles and luminaires.
for x,z in [(-36,-50),(36,-50),(-36,51),(36,51)]:
 box(x-.15,x+.15,z-.15,z+.15,0,18.4,'post')
 box(x-.9,x+.9,z-.2,z+.2,18.4,19,'whiteroof','whiteroof')
# Cross-shaped footprint deliberately excludes all four private corner plots.
foot=[(-37,-51),(-33.6,-51),(-33.6,-63.6),(31.1,-63.6),(31.1,-51),(37,-51),(39.1,-46.9),(61.3,-46.9),(61.3,45.5),(39.1,45.5),(37,51),(30.9,53.1),(30.9,67),(-35.5,67),(-35.5,53.1),(-37,51),(-40.3,48.3),(-67.3,48.3),(-67.3,-47.1),(-40.3,-47.1)]
shape={'wide':round(2*67.3/HEIGHT,5),'high':1,'deep':round(2*67/HEIGHT,5),'heading':28.8,'size':.38,'footprint':[[round(x/HEIGHT,5),round(z/HEIGHT,5)] for x,z in foot],'faces':faces}
for path in [ROOT/'data/places-map/shaped'/f'{ID}.webp',ROOT/'assets/home/shapes/shaped'/f'{ID}.webp']:
 path.parent.mkdir(parents=True,exist_ok=True)
 for q in range(80,30,-5):
  b=io.BytesIO();atlas.save(b,'WEBP',quality=q,method=4,exact=True)
  if len(b.getvalue())<=131072:break
 assert len(b.getvalue())<=131072
 path.write_bytes(b.getvalue())
if args.shape_only:print(json.dumps(shape,separators=(',',':')))
else:
 p=ROOT/'places-map/data/shapes.json';shapes=json.load(open(p));shapes[ID]=shape;p.write_text('{\n'+',\n'.join(' '+json.dumps(k)+': '+json.dumps(v,separators=(',',':')) for k,v in sorted(shapes.items()))+'\n}\n')
