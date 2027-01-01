from pathlib import Path
from PIL import Image
import numpy as np
from scipy.ndimage import distance_transform_edt
import io,json,math,shutil
root=Path('.'); prior=Path('../prior')
stem='memorial-winston-churchill'; id='churchill'
views={}; x=0
# 3 separate atlas views, same common baseline and pixels/metre
for v in ['front','side','back']:
 f=prior/(stem+'-'+v+'.png')
 shutil.copy(f,root/'assets/towns/landmarks'/f.name)
 a=Image.open(f).convert('RGBA'); alpha=np.asarray(a)[:,:,3];b=a.getchannel('A').point(lambda s:255 if s>128 else 0).getbbox()
 # fill only outside silhouette (atlas crop). Geometry supplies silhouette, so texture has no punched-out holes.
 ar=np.array(a); inds=distance_transform_edt(alpha<=128,return_distances=False,return_indices=True)
 fill=ar[tuple(inds)];ar[alpha<=128]=fill[alpha<=128];ar[:,:,3]=255
 img=Image.fromarray(ar).crop(b)
 scale=.8;img=img.resize((round(img.width*scale),round(img.height*scale)),Image.Resampling.LANCZOS)
 views[v]={'image':img,'box':b,'offset':x,'scale':scale};x+=img.width+2
size=(x-2,max(a['image'].height for a in views.values())); atlas=Image.new('RGB',size)
for v in views.values():atlas.paste(v['image'].convert('RGB'),(v['offset'],0))
out=root/'data/places-map/shaped/churchill.webp'
for q in range(82,25,-4):
 b=io.BytesIO();atlas.save(b,'WEBP',quality=q,method=3)
 if len(b.getvalue())<=40960:break
assert len(b.getvalue())<=40960,len(b.getvalue())
out.write_bytes(b.getvalue())
# Coordinates are measured from generated elevation image: x is front horizontal, y=image row, z=side depth in pixels,
# forward towards image-side left. Project nearest dominant outward face onto corresponding texture.
# 12-sided tapered cross sections build the recognizable head, coat, trouser legs, arm pose and base.
faces=[]; unit=440;centre=256
def uv(view,p):
 X,Y,Z=p; u={'front':X,'back':512-X,'side':256-Z}[view];v=Y
 o=views[view];b=o['box']; sc=o['scale']
 return ((o['offset']+min(b[2]-.5,max(b[0]+.5,u)-0)*sc-b[0]*sc)/size[0], (min(b[3]-.5,max(b[1]+.5,v))-b[1])*sc/size[1])
def emit(p,view=None,uvp=None):
 # independently compute normal in map actual axes
 xyz=np.array([[a[0]-centre,480-a[1],a[2]] for a in p]); n=np.cross(xyz[1]-xyz[0],xyz[2]-xyz[0]);
 if np.linalg.norm(n)<.0001:return
 n=n/np.linalg.norm(n)
 if view is None: view='front' if n[2]>=abs(n[0]) else 'back' if -n[2]>=abs(n[0]) else 'side'
 shade={'front':1,'back':.92,'side':.86}[view]
 if abs(n[1])>.65:shade=.89
 f=[shade]
 for ix,a in enumerate(p):
  X,Y,Z=a;f.extend([round((X-centre)/unit,5),round((480-Y)/unit,5),round(Z/unit,5),*map(lambda z:round(z,5),uv(view,uvp[ix] if uvp else a))])
 faces.append(f)
def tube(rings,n=12):
 # each: image row, front-x-centre, depth-centre, x radius, z radius
 ring=[]
 for y,x,z,rx,rz in rings:
  # start at front, wind clockwise from above
  ring.append([(x+rx*math.sin(2*math.pi*k/n),y,z+rz*math.cos(2*math.pi*k/n)) for k in range(n)])
 for a,b in zip(ring[:-1],ring[1:]):
  for j in range(n):
   k=(j+1)%n;emit([a[j],a[k],b[k],b[j]])
 # endcaps
 emit(ring[0][::-1]);emit(ring[-1])
# granite plinth stepped and tapered (squared, not elliptical)
def box(rings):
 ring=[[(x-rx,y,z+rz),(x+rx,y,z+rz),(x+rx,y,z-rz),(x-rx,y,z-rz)] for y,x,z,rx,rz in rings]
 for a,b in zip(ring[:-1],ring[1:]):
  for j,v in enumerate(['front','side','back','side']):
   k=(j+1)%4;emit([a[j],a[k],b[k],b[j]],v)
 emit(ring[0][::-1],'side')
 # use solid stone / bronze area from approved front elevation to texture the exposed horizontal cap
 top=ring[-1]; y=340 if rings[-1][0]==320 else 315
 tex=[(182,y,0),(328,y,0),(328,y+8,0),(182,y+8,0)]
 emit(top,'front',tex)
box([(480,256,0,117,83),(468,256,0,116,82),(453,256,0,108,76),(328,256,0,95,61),(320,256,0,89,55)])
box([(320,256,0,68,46),(312,256,0,67,45)])
# body: treat lower row to top, correct face winding
tube([(197,253,-11,49,30),(173,253,-6,49,33),(142,253,-5,44,35),(109,251,-5,43,32),(88,250,-7,30,24),(77,251,-5,14,17)])
# head & neck slope, distinctive Churchill bald head
tube([(90,250,0,12,14),(77,250,6,15,17),(66,250,7,17,19),(52,251,8,16,19),(42,251,8,10,12),(40,251,8,2,3)],12)
# left relaxed arm from shoulders down to hand; right elbow bent with hand near waist
tube([(216,196,0,7,10),(205,197,-2,10,11),(184,199,-4,11,13),(153,201,-5,12,15),(124,208,-5,15,17),(98,219,-5,14,17)],10)
tube([(154,283,17,10,11),(151,297,13,13,13),(140,315,6,13,13),(126,318,-1,11,13),(109,306,-6,15,15),(94,289,-7,13,16)],10)
# trousers and separate feet
tube([(312,227,13,18,22),(306,228,3,17,16),(290,230,-5,12,14),(260,229,-4,15,15),(231,231,-7,20,19),(191,232,-7,23,20)],10)
tube([(312,284,-20,16,23),(306,284,-16,15,16),(285,281,-13,12,15),(255,278,-14,16,17),(228,273,-12,20,20),(192,274,-7,23,20)],10)
shape={'wide':234/440,'height':1,'high':1,'deep':166/440,'heading':0,'size':.82,'faces':faces}
del shape['height']
f=root/'places-map/data/shapes.json';old=f.read_text().rstrip();f.write_text(old[:-1].rstrip()+',\n '+json.dumps(id)+': '+json.dumps(shape,separators=(',',':'))+'\n}\n')
# preserve explicit 3D on manual near zoom (not true nearby dive)
f=root/'places-map/src/monuments.js';s=f.read_text();s=s.replace("id: 'churchill',\n","id: 'churchill',\n    shapeClose: true,\n",1);f.write_text(s)
print('churchill',size,len(out.read_bytes()),len(faces))
