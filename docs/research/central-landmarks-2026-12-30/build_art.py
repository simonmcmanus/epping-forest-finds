from pathlib import Path
from PIL import Image,ImageDraw,ImageFont,ImageFilter
import numpy as np,math,json,io,random
OUT=Path('deliverables');OUT.mkdir(exist_ok=True)
A=OUT/'assets/towns/landmarks';A.mkdir(parents=True,exist_ok=True)
D=OUT/'data/places-map';(D/'shaped').mkdir(parents=True,exist_ok=True);(D/'local').mkdir(exist_ok=True);(D/'close/local').mkdir(parents=True,exist_ok=True)
rng=np.random.default_rng(42)
FONT='/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'
TILE=256
class Model:
 def __init__(self,id,heading,high,foot):self.id=id;self.heading=heading;self.high=high;self.foot=foot;self.tiles=[];self.faces=[]
 def tex(self,name,image):
  if image.mode!='RGB':image=image.convert('RGB')
  image=image.resize((TILE,TILE),Image.Resampling.LANCZOS)
  a=np.asarray(image,dtype=np.int16);a=np.clip(a+rng.normal(0,2,a.shape[:2])[...,None],0,255).astype(np.uint8)
  self.tiles.append((name,Image.fromarray(a)));return len(self.tiles)-1
 def flat(self,name,color):return self.tex(name,Image.new('RGB',(TILE,TILE),color))
 def face(self,pts,t,shade=1,uv=None):
  if uv is None:uv=[(0,1),(1,1),(1,0),(0,0)] if len(pts)==4 else [(0,1),(1,1),(.5,0)] if len(pts)==3 else [(0,1)]*len(pts)
  self.faces.append((shade,pts,t,uv))
 def box(self,x0,x1,z0,z1,y0,y1,mat,roof=None):
  f,b,l,r=(mat,)*4 if isinstance(mat,int) else mat
  a,c,d,e=[(x0,y0,z1),(x1,y0,z1),(x1,y0,z0),(x0,y0,z0)]
  A,C,D,E=[(x0,y1,z1),(x1,y1,z1),(x1,y1,z0),(x0,y1,z0)]
  for p,t,s in [([a,c,C,A],f,1),([d,e,E,D],b,.88),([e,a,A,E],l,.84),([c,d,D,C],r,.91),([A,C,D,E],roof if roof is not None else f,.94)]:self.face(p,t,s)
 def hip(self,x0,x1,z0,z1,y0,y1,ridge,t):
  # long ridge runs east-west, front and rear trapezoids, hipped ends.
  a,b,c,d=[(x0,y0,z1),(x1,y0,z1),(x1,y0,z0),(x0,y0,z0)];e,f=[(ridge[0],y1,(z0+z1)/2),(ridge[1],y1,(z0+z1)/2)]
  self.face([a,b,f,e],t,1);self.face([c,d,e,f],t,.85);self.face([d,a,e],t,.86);self.face([b,c,f],t,.95)
 def gable(self,x0,x1,z0,z1,y0,y1,wall,roof):
  mid=(x0+x1)/2;a,b,c,d=[(x0,y0,z1),(x1,y0,z1),(x1,y0,z0),(x0,y0,z0)];e,f=[(mid,y1,z1),(mid,y1,z0)]
  self.face([a,b,e],wall);self.face([c,d,f],wall,.87);self.face([a,e,f,d],roof,.84);self.face([e,b,c,f],roof,1)
 def build(self):
  # one atlas tile per deliberately hand-painted material. Half-pixel inset prevents neighbour bleeding.
  cols=4;rows=math.ceil(len(self.tiles)/cols);atlas=Image.new('RGB',(cols*TILE,rows*TILE))
  for i,(n,img) in enumerate(self.tiles):atlas.paste(img,(i%cols*TILE,i//cols*TILE))
  faces=[]
  for shade,pts,t,uv in self.faces:
   f=[shade]
   for p,(u,v) in zip(pts,uv):
    f.extend([round(x/self.high,5) for x in p]);f.extend([round((t%cols*TILE+1+u*(TILE-2))/atlas.width,6),round((t//cols*TILE+1+v*(TILE-2))/atlas.height,6)])
   faces.append(f)
  xs=[x for x,z in self.foot];zs=[z for x,z in self.foot]
  shape={'heading':self.heading,'wide':round((max(xs)-min(xs))/self.high,5),'high':1,'deep':round((max(zs)-min(zs))/self.high,5),'size':.82,'footprint':[[round(x/self.high,5),round(z/self.high,5)] for x,z in self.foot],'faces':faces}
  return shape,atlas

def panel(w=512,h=512,col=(193,184,154)):
 return Image.new('RGB',(w,h),col)
def masonry(im,box,color,line,brick=(9,5)):
 d=ImageDraw.Draw(im);d.rectangle(box,fill=color);x0,y0,x1,y1=box;w,h=brick
 for y in range(y0,y1,h):
  d.line((x0,y,x1,y),fill=line,width=1)
  for x in range(x0+((y-y0)//h%2)*w//2,x1,w):d.line((x,y,x,min(y1,y+h)),fill=line,width=1)
def window(d,box,cols=4,rows=5,frame='#353d35',glass='#8f9d99',trim='#d2c7a6'):
 x,y,X,Y=box;d.rectangle((x-2,y-2,X+2,Y+2),fill=trim);d.rectangle(box,fill=frame);d.rectangle((x+2,y+2,X-2,Y-2),fill=glass)
 for j in range(1,cols):xx=round(x+(X-x)*j/cols);d.line((xx,y,xx,Y),fill=frame,width=2)
 for j in range(1,rows):yy=round(y+(Y-y)*j/rows);d.line((x,yy,X,yy),fill=frame,width=1)
def roofing(c='#8e4934',dark='#653b2d'):
 im=panel(256,256,c);d=ImageDraw.Draw(im)
 for j in range(0,256,7):
  d.line((0,j,256,j),fill=dark)
  for x in range((j//7%2)*5,256,10):d.line((x,j,x,j+7),fill=dark)
 return im

def odeon():
 p=[(-10.94,-25.35),(9.58,-27.42),(13.55,8.89),(11.93,12.61),(13.24,25.13),(3.39,26.45),(-7.12,27.42),(-8.42,15.19),(-11.47,9.14),(-13.55,-12.83),(-10.58,-20.66)]
 m=Model('historic-odeon-south-woodford',-91,16.1,p);im=panel(768,512);d=ImageDraw.Draw(im)
 # Original architectural texture, no source-photo pixels. Five Art Deco vertical window strips,
 # pale brick, black glazed surrounds, brick horizontal top stripe and cobalt fascia.
 masonry(im,(0,0,767,511),'#c6bd9e','#aca78a',(15,7));d=ImageDraw.Draw(im)
 # front spans local x -7.1 to +13.25. Decorated facade occupying most of this span.
 x0=int(((-7.2+13.55)/27.1)*768);x1=int(((13.3+13.55)/27.1)*768);L=x1-x0
 d.rectangle((x0,9,x1,75),fill='#b4ad94');d.rectangle((x0,61,x1,102),fill='#884b44')
 d.rectangle((x0+int(.15*L),53,x1-int(.15*L),416),fill='#3e4949')
 for j in range(5):
  x=x0+int((.18+j*.135)*L);X=x+int(.102*L)
  d.rectangle((x-4,69,X+4,390),fill='#b7ac8d');d.rectangle((x,73,X,386),fill='#51636a')
  window(d,(x+2,95,X-2,215),4,8,'#48535a','#98acb4','#999784')
  d.rectangle((x-1,216,X+1,255),fill='#d2c9ac')
  window(d,(x+2,257,X-2,382),4,7,'#43545c','#a0b9ba','#b5ab93')
  d.polygon([(x,78),(X,78),(X-2,91),(x+2,91)],fill='#c9c3a5')
 d.rectangle((x0,387,x1,432),fill='#23488a');d.rectangle((x0,388,x1,393),fill='#c2c2b2');d.rectangle((x0,429,x1,432),fill='#a1a798')
 d.rectangle((x0,432,x1,511),fill='#b6b5a5')
 for j in range(4):
  x=x0+int((.04+j*.235)*L);X=x+int(.18*L)
  d.rectangle((x,447,X,511),fill='#2a3f5c');d.rectangle((x+5,453,X-5,502),fill='#566e80')
  d.line(((x+X)//2,453,(x+X)//2,511),fill='#193a66',width=3)
 font=ImageFont.truetype(FONT,43);d.text(((x0+x1)/2,385),'ODEON',font=font,anchor='ms',fill='#d8d9ce',stroke_width=2,stroke_fill='#34495d')
 F=m.tex('front',im)
 side=panel(768,512,'#b8af93');masonry(side,(0,0,767,511),'#c1b89b','#a69d81',(15,7));d=ImageDraw.Draw(side);d.rectangle((0,31,767,90),fill='#724b41')
 for j in range(8):
  x=22+j*94;d.line((x-6,75,x-6,511),fill='#8c8570',width=3)
  if j<5:
   window(d,(x,110,x+36,240),4,6,'#394a4e','#839b9f','#a69c82')
   window(d,(x+1,280,x+34,378),3,5,'#445052','#839598','#ada58a')
  else:
   d.rectangle((x,150,x+44,475),fill='#aaa18a')
 d.rectangle((0,467,767,511),fill='#967a63');S=m.tex('sides',side)
 rear=panel(512,512,'#887563');masonry(rear,(0,0,511,511),'#957f67','#7d6e5c',(14,7));d=ImageDraw.Draw(rear)
 d.rectangle((48,367,129,510),fill='#4f5a54');d.rectangle((388,403,460,510),fill='#514f41')
 for j in range(4):window(d,(60+j*110,90,94+j*110,146),2,3,'#59584e','#818f8e','#9f9179')
 B=m.tex('rear',rear);roof=m.tex('roof',roofing('#777c70','#626957'));pale=m.flat('parapet','#bbb59d');navy=m.flat('canopy','#244795')
 # Exact outer footprint with original wall projections on every edge, flat roof triangulation.
 h=15.1
 for i,(x,z) in enumerate(p):
  X,Z=p[(i+1)%len(p)];dx=X-x;dz=Z-z
  # winding CCW local (outward faces). choose texture via edge orientation and position
  if (z+Z)/2>19:t=F;u=lambda xx,zz:(xx+13.55)/27.1
  elif (z+Z)/2<-19:t=B;u=lambda xx,zz:(xx+13.55)/27.1
  else:t=S;u=lambda xx,zz:(zz+27.42)/54.84
  m.face([(x,0,z),(X,0,Z),(X,h,Z),(x,h,z)],t,.87 if t==S else 1,[(u(x,z),1),(u(X,Z),1),(u(X,Z),0),(u(x,z),0)])
 # triangulate nonconvex polygon for flat roof
 def cross(a,b,c):return (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])
 pts=p[:];area=sum(a[0]*b[1]-b[0]*a[1] for a,b in zip(pts,pts[1:]+pts[:1]))
 if area<0:pts.reverse()
 while len(pts)>3:
  for i,b in enumerate(pts):
   a,c=pts[i-1],pts[(i+1)%len(pts)]
   if cross(a,b,c)<1e-6:continue
   if any(min(cross(a,b,q),cross(b,c,q),cross(c,a,q))>=-1e-7 for q in pts if q not in (a,b,c)):continue
   m.face([(x,h,z)for x,z in (a,b,c)],roof,.92,[(.05,.05),(.95,.05),(.5,.95)]);pts.pop(i);break
  else:break
 if len(pts)==3:m.face([(x,h,z)for x,z in pts],roof,.92)
 # shallow raised central parapet plus canopy, the latter projects a fraction into footprint's forecourt.
 m.box(-4.7,10.3,25,26.1,15.1,16.1,pale)
 m.box(-7.2,13.2,25.1,26.2,3.0,4.05,navy)
 return m

def pavilion():
 p=[(17.43,8.25),(-17.77,7.96),(-17.68,.93),(-8.71,1.05),(-8.69,-1.02),(-2.51,-.94),(-2.42,-8.25),(10.74,-8.08),(10.69,-4.31),(17.14,-4.21),(17.12,-2.33),(17.77,-2.3)]
 m=Model('historic-essex-county-cricket-pavilion',132,12.9,p)
 wall=panel(768,256,'#dfd8bd');d=ImageDraw.Draw(wall);d.rectangle((0,208,767,255),fill='#8d7255')
 for j in range(9):
  x=j*85;d.rectangle((x,0,x+7,207),fill='#293b33');d.rectangle((x,108,x+85,127),fill='#33483c')
  if j in [0,2,4,8]:
   d.rectangle((x+20,54,x+65,207),fill='#315e4d');window(d,(x+24,57,x+61,111),4,4,'#2f3b32','#a1b0aa','#d2ceb3')
  else:
   window(d,(x+18,60,x+68,139),3,5,'#253c31','#9caaa1','#d3d3b9')
   d.rectangle((x+18,142,x+68,188),fill='#3c6752')
  d.line((x+8,16,x+34,53),fill='#2c3a33',width=7);d.line((x+77,16,x+52,53),fill='#2c3a33',width=7)
 d.rectangle((0,0,767,12),fill='#2a3c32');d.rectangle((0,192,767,207),fill='#354538');ground=m.tex('veranda',wall)
 wing=panel(256,256,'#dfd8bd');d=ImageDraw.Draw(wing);d.rectangle((0,205,255,255),fill='#947955');d.rectangle((101,52,155,207),fill='#315e4d');window(d,(108,57,147,121),3,5,'#364639','#a1b0aa','#d2ceb3');window(d,(22,60,78,141),3,5,'#253c31','#9caaa1','#d3d3b9');window(d,(178,60,233,141),3,5,'#253c31','#9caaa1','#d3d3b9');
 for xx in (4,83,167,248):d.rectangle((xx,0,xx+7,207),fill='#293b33');d.line((xx,10,xx+20 if xx<130 else xx-20,40),fill='#293b33',width=5)
 d.rectangle((0,0,255,12),fill='#2a3c32');d.rectangle((0,192,255,207),fill='#354538');wingmat=m.tex('wing doors and paired sashes',wing)
 upper=panel(768,256,'#dacfb0');d=ImageDraw.Draw(upper)
 for j in range(9):
  x=j*85;d.rectangle((x,0,x+6,244),fill='#334439');window(d,(x+11,22,x+72,188),5,5,'#4d5144','#a6b2af','#e1d9bd')
 d.rectangle((0,197,767,254),fill='#3b483d')
 for j in range(0,768,14):d.rectangle((j,191,j+3,246),fill='#263c31')
 d.rectangle((0,190,767,195),fill='#435346');up=m.tex('balcony dormer',upper)
 gable=panel(256,256,'#e5dfcb');d=ImageDraw.Draw(gable);d.line((2,250,128,5,253,250),fill='#2d3830',width=16);d.rectangle((5,231,251,255),fill='#36463a');d.line((128,4,128,255),fill='#2f4037',width=10);d.line((35,194,128,106,223,194),fill='#39483d',width=9);G=m.tex('timber gable',gable)
 clock=gable.copy();d=ImageDraw.Draw(clock);d.ellipse((92,142,164,214),fill='#efe3c6',outline='#233d35',width=6)
 for j in range(12):
  a=2*math.pi*j/12;x=128+28*math.sin(a);y=178-28*math.cos(a);d.ellipse((x-2,y-2,x+2,y+2),fill='#33433b')
 d.line((128,178,128,160),width=3,fill='#243b31');d.line((128,178,145,184),width=3,fill='#243b31');C=m.tex('clock gable',clock)
 red=m.tex('red tiles',roofing('#964b33','#6e382d'));dark=m.tex('wing tiles',roofing('#654b3e','#42372e'));green=m.flat('painted timber','#2d4739');cream=m.flat('posts','#d0c7ae');brick=m.flat('brick podium','#8a7356')
 copper=m.tex('cupola',roofing('#667376','#4a5858'))
 # Long brick base and front timber veranda; plan source uses main block and projecting back rooms.
 m.box(-17.4,17.4,1,8,0,.65,brick)
 m.box(-10.6,10.6,-3.8,7.7,.65,3.85,ground)
 m.box(-17.5,-12.4,1.1,7.9,.65,3.5,wingmat);m.box(12.4,17.4,-2.1,7.9,.65,3.5,wingmat)
 m.box(-12.4,-10.6,1.3,7.8,.65,3.35,ground);m.box(10.6,12.4,-2.2,7.8,.65,3.35,ground)
 m.hip(-17.6,-12.2,.9,8.1,3.45,5.65,[-16.5,-13.2],dark)
 m.hip(12.2,17.55,-2.4,8.1,3.45,5.65,[13.5,16.1],dark)
 m.hip(-12.45,-10.55,1.2,8.,3.35,4.0,[-12,-11.0],dark);m.hip(10.55,12.45,-2.1,8.,3.35,4.0,[11.1,12],dark)
 m.hip(-11.15,11.15,-4.1,8.3,3.8,8.6,[-7.2,7.2],red)
 # Main upper player room with glazed verandah and three striking black-and-white gables.
 m.box(-8.6,8.6,-1.8,5.75,4.85,7.5,up)
 m.gable(-9,-5.2,1.9,6.1,7.2,9.1,G,red);m.gable(5.2,9,1.9,6.1,7.2,9.1,G,red)
 m.gable(-2.75,2.75,-.6,6.3,8.35,10.75,C,red)
 # Rear room with twin gables, as described in Historic England listing.
 m.box(-2.4,10.5,-8.0,-3.6,.65,4.0,ground)
 m.gable(-2.5,3.9,-8.2,-2.9,4.0,6.5,G,red);m.gable(3.9,10.6,-8.2,-2.9,4.0,6.5,G,red)
 # Cupola plinth and open arcade, dome suggested by faceted tapered roof.
 m.box(-.95,.95,.1,1.7,10.1,11.1,copper)
 for x in [-.95,.75]:
  for z in [.1,1.5]:m.box(x,x+.2,z,z+.2,11.1,12.15,cream)
 m.box(-1.05,1.05,-.02,1.8,12.1,12.3,copper)
 for j in range(8):
  a,b=j*math.pi/4,(j+1)*math.pi/4
  def q(r,y,t):return (r*math.cos(t),y,.89+r*math.sin(t))
  m.face([q(1.05,12.3,a),q(1.05,12.3,b),q(.52,12.7,b),q(.52,12.7,a)],copper,.91)
  m.face([q(.52,12.7,a),q(.52,12.7,b),(0,12.9,.89)],copper,.94)
 # Thin veranda posts and shallow projecting painted balcony structure – true volume, not a flat postcard.
 for j in range(13):
  x=-16.7+j*2.78;m.box(x,x+.12,7.55,7.76,.65,3.8,green)
 m.box(-9,9,5.85,6.04,4.85,5.05,green)
 for j in range(46):
  x=-8.95+j*.394;m.box(x,x+.065,5.88,6,5.05,5.75,green)
 m.box(-9,9,5.84,6.08,5.75,5.85,green)
 return m

def render(shape,atlas,angle,pitch,W,H,share=None):
 a=np.asarray(atlas.convert('RGB')); ang=math.radians(angle);pit=math.radians(pitch)
 eye=np.array([math.sin(ang)*math.cos(pit),math.sin(pit),math.cos(ang)*math.cos(pit)]);right=np.array([math.cos(ang),0,-math.sin(ang)]);up=np.cross(eye,right)
 faces=[(f[0],np.array(f[1:]).reshape(-1,5)) for f in shape['faces']];verts=np.concatenate([f[:,:3] for _,f in faces]);q=np.array([verts@right,verts@up]).T;mn=q.min(0);mx=q.max(0)
 scale=share or min((W*.91)/(mx[0]-mn[0]),(H*.91)/(mx[1]-mn[1]))
 def proj(p):
  t=np.array([p[:,:3]@right,p[:,:3]@up]).T;xy=(t-(mn+mx)/2)*scale;xy[:,1]*=-1;xy[:,0]+=W/2;xy[:,1]+=H*.49;return xy,p[:,:3]@eye
 img=np.zeros((H,W,4),np.uint8);z=np.full((H,W),-1e6)
 for shade,p in faces:
  points,d=proj(p)
  for i in range(1,len(p)-1):
   ind=[0,i,i+1];xy=points[ind,:];dep=d[ind];tex=p[ind,3:];x0=max(0,math.floor(xy[:,0].min()));x1=min(W,math.ceil(xy[:,0].max()+1));y0=max(0,math.floor(xy[:,1].min()));y1=min(H,math.ceil(xy[:,1].max()+1))
   if x1<=x0 or y1<=y0:continue
   mat=np.array([xy[1]-xy[0],xy[2]-xy[0]]).T
   if abs(np.linalg.det(mat))<1e-8:continue
   X,Y=np.meshgrid(np.arange(x0,x1)+.5,np.arange(y0,y1)+.5);w=np.linalg.solve(mat,np.array([X.ravel()-xy[0,0],Y.ravel()-xy[0,1]]));u=w[0].reshape(X.shape);v=w[1].reshape(X.shape);w0=1-u-v
   mask=(u>=0)&(v>=0)&(w0>=0);dep1=w0*dep[0]+u*dep[1]+v*dep[2];mask&=dep1>z[y0:y1,x0:x1]
   U=np.clip((w0*tex[0,0]+u*tex[1,0]+v*tex[2,0])*a.shape[1],0,a.shape[1]-1).astype(int);V=np.clip((w0*tex[0,1]+u*tex[1,1]+v*tex[2,1])*a.shape[0],0,a.shape[0]-1).astype(int)
   rgb=np.clip(a[V,U]*shade,0,255).astype(np.uint8)
   img[y0:y1,x0:x1,:3][mask]=rgb[mask];img[y0:y1,x0:x1,3][mask]=255;z[y0:y1,x0:x1][mask]=dep1[mask]
 return Image.fromarray(img)
def encode(im,file,cap):
 for q in range(86,18,-4):
  b=io.BytesIO();im.save(b,'WEBP',quality=q,method=4)
  if len(b.getvalue())<=cap:file.write_bytes(b.getvalue());return len(b.getvalue())
 return encode(im.resize((round(im.width*.88),round(im.height*.88)),Image.Resampling.LANCZOS),file,cap)
models={}
for make in [odeon,pavilion]:
 m=make();shape,atlas=m.build();models[m.id]=shape
 # shared scale and baseline across transparent orthographic elevations.
 factor=430/max(shape['wide'],shape['deep'],1)
 for label,angle in [('front',0),('side',90),('back',180)]:
  im=render(shape,atlas,angle,0,512,512,factor);box=im.getbbox();a=Image.new('RGBA',(512,512));a.paste(im.crop(box),((512-(box[2]-box[0]))//2,480-(box[3]-box[1])));a.save(A/(m.id+'-'+label+'.png'))
 paint=render(shape,atlas,28,16,1300,1000);paint.save(A/(m.id+'.png'))
 crop=paint.crop(paint.getbbox())
 atlasbytes=encode(atlas,D/'shaped'/(m.id+'.webp'),40960)
 for folder,maxh,cap in [('local',144,8192),('close/local',480,40960)]:
  factor=min(1,maxh/crop.height);im=crop.resize((round(crop.width*factor),round(crop.height*factor)),Image.Resampling.LANCZOS)
  print(m.id,folder,im.size,encode(im,D/folder/(m.id+'.webp'),cap))
 print(m.id,'atlas',atlasbytes,'a',round(crop.width/crop.height,3),'faces',len(shape['faces']))
 prev=Image.new('RGB',(640,480),'#e9e4d8');a=paint.resize((624,480),Image.Resampling.LANCZOS);prev.paste(a,(8,0),a);prev.save(m.id+'-preview.jpg',quality=93)
json.dump(models,open(OUT/'shapes-delta.json','w'),separators=(',',':'))
