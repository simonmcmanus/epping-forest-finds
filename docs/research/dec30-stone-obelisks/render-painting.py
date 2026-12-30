import json,numpy as np,math,sys
from PIL import Image,ImageDraw
id=sys.argv[1]
s=json.load(open('places-map/data/shapes.json'))[id]
a=np.asarray(Image.open('data/places-map/shaped/'+id+'.webp').convert('RGBA'))
size=780
def render(angle,pitch=13):
 ang=math.radians(angle);pit=math.radians(pitch)
 eye=np.array([math.sin(ang)*math.cos(pit),math.sin(pit),math.cos(ang)*math.cos(pit)])
 right=np.array([math.cos(ang),0,-math.sin(ang)])
 up=np.cross(eye,right)
 faces=[(f[0],np.array(f[1:]).reshape(-1,5)) for f in s['faces']]
 verts=np.concatenate([f[:,0:3] for _,f in faces]); view=np.array([verts @ right,verts @ up]).T
 mn=view.min(0);mx=view.max(0);scale=(size-40)/max(mx-mn)
 def proj(p):
  t=np.array([p[:,0:3] @ right,p[:,0:3] @ up]).T
  xy=(t-(mn+mx)/2)*scale;xy[:,1]*=-1;return xy+size/2,p[:,0:3]@eye
 img=np.zeros((size,size,4),np.uint8);z=np.full((size,size),-1e6)
 for shade,p in faces:
  points,d=proj(p)
  for i in range(1,len(p)-1):
   ind=[0,i,i+1];xy=points[ind,:];depth=d[ind];tex=p[ind,3:]; x0=max(0,math.floor(xy[:,0].min()));x1=min(size,math.ceil(xy[:,0].max()+1));y0=max(0,math.floor(xy[:,1].min()));y1=min(size,math.ceil(xy[:,1].max()+1))
   if x1<=x0 or y1<=y0:continue
   mat=np.array([xy[1]-xy[0],xy[2]-xy[0]]).T
   if abs(np.linalg.det(mat))<1e-8:continue
   X,Y=np.meshgrid(np.arange(x0,x1)+.5,np.arange(y0,y1)+.5)
   w=np.linalg.solve(mat,np.array([X.ravel()-xy[0,0],Y.ravel()-xy[0,1]]));u=w[0].reshape(X.shape);v=w[1].reshape(X.shape);w0=1-u-v
   mask=(u>=0)&(v>=0)&(w0>=0)
   D=w0*depth[0]+u*depth[1]+v*depth[2];mask&=D>z[y0:y1,x0:x1]
   U=np.clip((w0*tex[0,0]+u*tex[1,0]+v*tex[2,0])*a.shape[1],0,a.shape[1]-1).astype(int)
   V=np.clip((w0*tex[0,1]+u*tex[1,1]+v*tex[2,1])*a.shape[0],0,a.shape[0]-1).astype(int)
   rgba=a[V,U];mask&=rgba[:,:,3]>100
   pix=rgba.copy();pix[:,:,:3]=np.clip(rgba[:,:,:3]*shade,0,255).astype(np.uint8);img[y0:y1,x0:x1][mask]=pix[mask];z[y0:y1,x0:x1][mask]=D[mask]
 return Image.fromarray(img)

img=render(28,9);img=img.crop(img.getchannel('A').getbbox());img.save('assets/towns/landmarks/'+id+'.png')
