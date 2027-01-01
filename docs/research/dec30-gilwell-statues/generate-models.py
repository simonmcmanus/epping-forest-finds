from pathlib import Path
from PIL import Image
import numpy as np
from scipy.ndimage import distance_transform_edt
import io,json,math,shutil
root=Path('.');src=Path('../new-art')
items=[('historic-gilwell-baden-powell-statue','Baden-Powell Statue','node/10005579286',.003158,51.650394,-90,1.9,.82),('historic-gilwell-buffalo-statue','Buffalo Statue','node/992820949',.002338,51.650303,-90,1.5,.78)]
def encode(img,cap,path):
 for q in range(80,0,-5):
  b=io.BytesIO();img.save(b,'WEBP',quality=q,method=2)
  if len(b.getvalue())<=cap:break
 if len(b.getvalue())>cap:
  if path.parent.name=='shaped':raise ValueError((path,len(b.getvalue()),cap))
  return encode(img.resize((round(img.width*.89),round(img.height*.89)),Image.Resampling.LANCZOS),cap,path)
 path.parent.mkdir(parents=True,exist_ok=True);path.write_bytes(b.getvalue());return len(b.getvalue())
def model(item):
 id,name,record,x,y,heading,high,scale=item; buffalo='buffalo' in id;views={};offset=0;sc=.65
 for view in ['front','side','back']:
  f=src/(id+'-'+view+'.png');shutil.copy(f,root/'assets/towns/landmarks'/f.name)
  a=Image.open(f).convert('RGBA');al=np.asarray(a)[:,:,3];b=a.getchannel('A').point(lambda s:255 if s>128 else 0).getbbox()
  # only original generated artwork, geometry defines silhouette; nearest opaque pixel fills transparent perimeter
  ar=np.array(a);inds=distance_transform_edt(al<=128,return_distances=False,return_indices=True);fill=ar[tuple(inds)];ar[al<=128]=fill[al<=128];ar[:,:,3]=255
  im=Image.fromarray(ar).crop(b).resize((round((b[2]-b[0])*sc),round((b[3]-b[1])*sc)),Image.Resampling.LANCZOS)
  views[view]={'im':im,'b':b,'x':offset};offset+=im.width+2
 size=(offset-2,max(o['im'].height for o in views.values()));atlas=Image.new('RGB',size)
 for o in views.values():atlas.paste(o['im'].convert('RGB'),(o['x'],0))
 print(id,'atlas',size,encode(atlas,40960,root/'data/places-map/shaped'/f'{id}.webp'))
 faces=[];unit=440
 def uv(v,p):
  X,Y,Z=p;o=views[v];b=o['b'];u={'front':X,'back':512-X,'side':256-Z}[v];return [(o['x']+(min(b[2]-.5,max(b[0]+.5,u))-b[0])*sc)/size[0],(min(b[3]-.5,max(b[1]+.5,Y))-b[1])*sc/size[1]]
 def emit(p,v=None,override=None):
  xyz=np.array([[X-256,480-Y,Z] for X,Y,Z in p]);n=np.cross(xyz[1]-xyz[0],xyz[2]-xyz[0]);norm=np.linalg.norm(n)
  if norm<.00001:return
  n=n/norm
  if v is None:
   v='front' if n[2]>=abs(n[0]) else 'back' if -n[2]>=abs(n[0]) else 'side'
   if buffalo and n[0]>abs(n[2]):v='back' # front head texture cannot be applied to the hindquarters
  if buffalo and override is None and n[1]>.45 and max(q[1] for q in p)<173:
   v='front' if sum(q[2] for q in p)>=0 else 'back';override=[(X,Y+max(0,n[1]-.45)*27,Z) for X,Y,Z in p]
  tone={'front':1,'back':.92,'side':.86}[v];f=[.89 if abs(n[1])>.65 else tone]
  for i,(X,Y,Z) in enumerate(p):
   f.extend([round((X-256)/unit,5),round((480-Y)/unit,5),round(Z/unit,5),*map(lambda n:round(n,5),uv(v,override[i] if override else (X,Y,Z)))])
  faces.append(f)
 def tube(rings,n=10,square=False,axis='y'):
  rs=[]
  for q in rings:
   if axis=='y':
    Y,X,Z,Rx,Rz=q
    rs.append([(X+Rx*(math.copysign(abs(math.sin(2*math.pi*j/n))**(.62 if square else 1),math.sin(2*math.pi*j/n))),Y,Z+Rz*(math.copysign(abs(math.cos(2*math.pi*j/n))**(.62 if square else 1),math.cos(2*math.pi*j/n)))) for j in range(n)])
   else:
    X,Y,Z,Ry,Rz=q
    rs.append([(X,Y+Ry*math.sin(2*math.pi*j/n),Z+Rz*math.cos(2*math.pi*j/n)) for j in range(n)])
  for a,b in zip(rs[:-1],rs[1:]):
   for j in range(n):
    k=(j+1)%n;emit([a[j],b[j],b[k],a[k]] if axis=='x' else [a[j],a[k],b[k],b[j]])
  emit(rs[0][::-1]);emit(rs[-1])
 def base(rings,capy):
  rs=[[(256-rx,y,rz),(256+rx,y,rz),(256+rx,y,-rz),(256-rx,y,-rz)] for y,rx,rz in rings]
  for a,b in zip(rs[:-1],rs[1:]):
   for i,v in enumerate(['front','side','back','side']):
    j=(i+1)%4;emit([a[i],a[j],b[j],b[i]],v)
  top=rs[-1];rx=rings[-1][1]*.65
  span=24 if buffalo and capy==210 else 6
  if buffalo and capy==193:capy=96;span=22
  emit(top,'front',[(256-rx,capy,0),(256+rx,capy,0),(256+rx,capy+span,0),(256-rx,capy+span,0)])
 if not buffalo:
  base([(480,65,55),(396,65,55),(387,62,52),(379,59,50),(358,58,49),(347,47,40)],360)
  # stance and central carved stone/staff, cloak wraps body in carved stylized silhouette
  tube([(347,235,6,18,25),(334,236,-2,15,19),(306,237,-5,15,18),(270,239,-9,19,23),(254,238,-8,20,24)],10,True)
  tube([(347,278,4,17,25),(334,277,-3,15,19),(303,276,-6,15,18),(269,274,-8,19,23),(254,275,-7,20,24)],10,True)
  tube([(346,257,-9,8,21),(300,256,-7,9,20),(257,256,-7,13,22),(180,256,-5,13,18)],8,True)
  tube([(288,256,-13,56,26),(266,256,-10,56,30),(222,256,-8,52,33),(176,256,-6,52,34),(137,256,-6,47,30),(102,256,-8,35,23),(87,257,-5,14,17)],12,True)
  tube([(182,254,23,37,12),(166,255,30,42,13),(152,256,20,42,16),(140,256,12,38,19)],10,True)
  tube([(103,257,1,14,16),(87,257,3,17,20),(75,257,5,19,22),(60,258,3,19,23),(45,258,1,14,17),(40,258,1,2,3)],12)
  wide=130/440;deep=110/440
 else:
  base([(480,156,86),(243,156,86),(238,160,90),(231,169,101),(202,169,101),(198,161,96)],210)
  base([(198,115,48),(192,117,48),(189,116,47)],193)
  # Bison torso horizontal from rear x right to front x left. Domed shoulders and tapered rump.
  tube([(346,111,0,24,29),(324,105,0,38,38),(291,97,0,43,42),(249,88,0,44,43),(204,84,0,50,50),(164,90,0,53,52),(144,97,0,35,39)],14,False,'x')
  tube([(174,91,0,48,37),(145,93,0,48,39),(121,105,0,37,36),(103,116,0,23,28),(94,119,0,12,22)],12,False,'x')
  # Head forelock, nose and horns, modest sculpted tail; legs separate and accurately angled
  tube([(132,83,0,22,29),(122,75,0,25,29),(112,86,0,22,24),(101,109,0,10,19)],10,False,'x')
  for z,offset in [(25,0),(-25,12)]:
   tube([(191,200+offset,z,12,9),(176,204+offset,z,9,9),(152,205+offset,z,12,11),(127,202+offset,z,17,15)],8)
   tube([(191,362-offset,z,10,9),(174,352-offset,z,9,9),(152,335-offset,z,12,11),(126,319-offset,z,18,14)],8)
  tube([(106,343,-1,5,5),(88,342,0,4,4),(74,348,0,5,4),(65,354,0,5,4),(58,352,0,3,4),(63,359,0,4,4),(72,362,0,3,4)],8)
  wide=338/440;deep=202/440
 shape={'wide':wide,'high':1,'deep':deep,'heading':heading,'size':.82,'faces':faces}
 a=Image.open(src/(id+'.png')).convert('RGBA');shutil.copy(src/(id+'.png'),root/'assets/towns/landmarks'/f'{id}.png');a=a.crop(a.getchannel('A').getbbox());budgets=json.load(open('scripts/image-budgets.json'))
 for k in ['places3dLocal','places3dLocalClose','placePaintings']:
  b=budgets[k];m=b.get('maxHeight',b.get('maxSide'));factor=min(1,m/(max(a.size) if k=='placePaintings' else a.height))
  img=a.resize((round(a.width*factor),round(a.height*factor)),Image.Resampling.LANCZOS);print(k,id,encode(img,b['maxFileBytes'],root/b['root']/f'{id}.webp'))
 return shape
shapes={o[0]:model(o) for o in items}
p=root/'places-map/data/shapes.json';old=p.read_text().rstrip();p.write_text(old[:-1].rstrip()+',\n'+',\n'.join(' '+json.dumps(k)+': '+json.dumps(v,separators=(',',':')) for k,v in shapes.items())+'\n}\n')
loc=[];cfg=[]
for id,name,record,x,y,heading,high,scale in items:
 im=Image.open('data/places-map/close/local/'+id+'.webp')
 loc.append(dict(id=id,t='high-beach',n=name,x=x,y=y,k='memorial',high=high,link='/nearby#place=id:'+record,a=round(im.width/im.height,3)))
 cfg.append(dict(id=id,name=name,scale=scale,eastMetres=0,northMetres=0,sizes=dict(zoomedOut=.9,closeUp=1.05)))
p=root/'places-map/data/locals.json';old=p.read_text().rstrip();p.write_text(old[:-1].rstrip()+',\n'+',\n'.join(' '+json.dumps(o,separators=(',',':')) for o in loc)+'\n]\n')
p=root/'data/places-map/buildings.json';old=p.read_text();j=old.rfind('  ]');p.write_text(old[:j].rstrip()+',\n'+',\n'.join('    '+json.dumps(o) for o in cfg)+'\n'+old[j:])
for id,s in shapes.items():print(id,len(s['faces']))
