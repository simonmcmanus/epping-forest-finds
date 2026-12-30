from pathlib import Path
from PIL import Image,ImageDraw,ImageFont,ImageFilter
import numpy as np,math,io,json
from scipy.ndimage import gaussian_filter
root=Path('.'); png=root/'assets/towns/landmarks'; rng=np.random.default_rng(966)
items=[
 {'id':'historic-pole-hill-obelisk','name':'Ordnance Survey Obelisk','town':'chingford','link':'node/5714876747','x':-0.001565,'y':51.63633,'heading':-90,'high':2.0,'scale':.86,'material':[153,151,142],'base':[117,117,106],
  'stack':[(480,84),(430,84),(426,81),(425,55),(419,53),(40,35)],'style':'pole'},
 {'id':'historic-high-stone','name':'The High Stone','town':'wanstead','link':'node/7508322036','x':0.01759,'y':51.574444,'heading':90,'high':1.8,'scale':.8,'material':[182,179,166],'base':[156,151,132],
  'stack':[(480,61),(398,62),(386,57),(372,38),(370,36),(40,29)],'style':'high'}]
def texture(col,rough=False):
 a=np.random.default_rng(rng.integers(1,1_000_000));fine=a.normal(0,18 if rough else 12,(512,512)); grain=a.normal(0,1,(512,512)); co=gaussian_filter(a.normal(0,20,(512,512)),5)*4; spots=gaussian_filter(grain,1.2)*18
 vals=np.asarray(col)[None,None,:]+(fine+co+spots)[:,:,None];return np.asarray(np.clip(vals,0,255),np.uint8)
def sprite(o,view):
 stack=o['stack']; mask=Image.new('L',(512,512)); draw=ImageDraw.Draw(mask)
 ring=[(256-w,y) for y,w in stack]+[(256+w,y) for y,w in stack[::-1]]
 draw.polygon(ring,fill=255)
 base=texture(o['base'],True);shaft=texture(o['material']);a=shaft.copy();edge=stack[3][0];a[edge:]=base[edge:]
 # subtle weathered moss concentrated on foot; mottled stone not noisy surface
 f=np.random.default_rng(rng.integers(1,1_000_000));moss=gaussian_filter(f.random((512,512)),5);moss=np.maximum(0,(moss-.49))*90; strength=np.clip((np.arange(512)-340)/140,0,1)[:,None];a=(a.astype(float)-moss[:,:,None]*strength[:,:,None]*np.array([.4,.1,.7])).clip(0,255).astype(np.uint8)
 im=Image.fromarray(a,'RGB').convert('RGBA');im.putalpha(mask);d=ImageDraw.Draw(im)
 if o['style']=='pole' and view=='front':
  d.ellipse((241,118,271,150),fill=(66,66,63,255),outline=(113,110,94,255),width=2)
  # plaque linework deliberately too small to imply readable speculative text; actual two plaques documented
  for y in range(124,145,4):d.line((247,y,265,y),fill=(140,136,121,255),width=1)
  d.rectangle((231,159,281,230),fill=(62,64,61,255),outline=(108,108,96,255),width=2)
  for y in range(165,224,5):d.line((236,y,276,y),fill=(113,111,98,255),width=1)
 if o['style']=='high':
  # Historic England records carved inscriptions on east side. Do not invent words.
  if view=='front':
   for y in range(146,199,6):d.line((237+(y%3),y,275-(y%4),y),fill=(130,127,115,130),width=1)
  # simple weathering and marked square base
  d.line((216,414,235,432,228,450),fill=(95,93,81,220),width=2);d.line((230,431,245,443,246,464),fill=(122,120,101,200))
 return im
def encode(a,cap,path):
 for q in range(75,0,-5):
  b=io.BytesIO();a.save(b,'WEBP',quality=q,method=2)
  if len(b.getvalue())<=cap:break
 if len(b.getvalue())>cap:
  return encode(a.resize((round(a.width*.88),round(a.height*.88)),Image.Resampling.LANCZOS),cap,path)
 path.parent.mkdir(parents=True,exist_ok=True);path.write_bytes(b.getvalue())
 return len(b.getvalue())
def build(o):
 id=o['id'];vs={};offset=0;scale=.7; unit=440
 for view in ['front','side','back']:
  a=sprite(o,view);a.save(png/f'{id}-{view}.png')
  b=a.getchannel('A').getbbox(); c=a.crop(b).resize((round((b[2]-b[0])*scale),round((b[3]-b[1])*scale)),Image.Resampling.LANCZOS)
  vs[view]=(b,c,offset);offset+=c.width+2
 size=(offset-2,max(c.height for _,c,_ in vs.values())); atlas=Image.new('RGBA',size)
 for k,(b,c,x) in vs.items():atlas.paste(c,(x,0))
 # standard packed alpha, actual geometry matches texture silhouette
 encode(atlas,40960,root/'data/places-map/shaped'/f'{id}.webp')
 color={'front':1,'side':.86,'back':.92,'top':.92};faces=[]
 def uv(view,X,Y,Z):
  b,c,x=vs[view];u={'front':256+X,'back':256-X,'side':256+Z}[view];return [(x+(u-b[0])*scale)/size[0],(Y-b[1])*scale/size[1]]
 def face(view,p,top=False):
  f=[color['top' if top else view]]
  for X,Y,Z in p:
   if top:
    # sample region on clear stone body, not shaded inscription
    v=uv(view,X*.5,85+Z*.3,0)
   else:v=uv(view,X,Y,Z)
   f.extend([round(X/unit,5),round((480-Y)/unit,5),round(Z/unit,5),*map(lambda n:round(n,5),v)])
  faces.append(f)
 rings=[[(w*-1,y,w),(w,y,w),(w,y,-w),(-w,y,-w)] for y,w in o['stack']]
 for a,b in zip(rings[:-1],rings[1:]):
  for i,view in enumerate(['front','side','back','side']):
   j=(i+1)%4;face(view,[a[i],a[j],b[j],b[i]])
 face('front',rings[-1][::-1],True)
 return {'wide':2*max(w for _,w in o['stack'])/unit,'high':1,'deep':2*max(w for _,w in o['stack'])/unit,'size':.82,'heading':o['heading'],'faces':faces}
shapes={o['id']:build(o) for o in items}
def append_obj(f,entries):
 p=Path(f);s=p.read_text().rstrip();p.write_text(s[:-1].rstrip()+',\n'+',\n'.join(' '+json.dumps(id)+': '+json.dumps(v,separators=(',',':')) for id,v in entries.items())+'\n}\n')
append_obj('places-map/data/shapes.json',shapes)
loc=[]; cfg=[]
for o in items:
 loc.append(dict(id=o['id'],t=o['town'],n=o['name'],x=o['x'],y=o['y'],k='memorial',high=o['high'],link='/nearby#place=id:'+o['link'],a=2*max(w for _,w in o['stack'])/440))
 cfg.append(dict(id=o['id'],name=o['name'],scale=o['scale'],eastMetres=0,northMetres=0,sizes=dict(zoomedOut=.9,closeUp=1.05)))
p=Path('places-map/data/locals.json');s=p.read_text().rstrip();p.write_text(s[:-1].rstrip()+',\n'+',\n'.join(' '+json.dumps(o,separators=(',',':')) for o in loc)+'\n]\n')
p=Path('data/places-map/buildings.json');s=p.read_text();j=s.rfind('  ]');p.write_text(s[:j].rstrip()+',\n'+',\n'.join('    '+json.dumps(o) for o in cfg)+'\n'+s[j:])
for id,shape in shapes.items():print(id,len(shape['faces']))
