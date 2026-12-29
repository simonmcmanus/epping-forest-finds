#!/usr/bin/env python3
"""Build small textured 3D memorials and painted map icons from original geometry.

Geometry source in scripts/war-memorial-models/<id>.json: X right from the
front, Y away from front, Z up, RGB per face. No third-party photograph is
shipped. Optional original render PNGs can be supplied with --art-dir; the
same mesh can generate a matching view when such a render is unavailable.
"""
import argparse, json, math
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "scripts/war-memorial-models"
DATA = ROOT / "data/places-map"
SHAPES = ROOT / "places-map/data/shapes.json"
LOCALS = ROOT / "places-map/data/locals.json"
def load(path):
    return json.loads(path.read_text())
def norm(model):
    faces=[]
    for f in model['faces']:
        v=np.asarray(f.get('vertices', f.get('positions')),dtype=float)
        if len(v)<3 or not np.isfinite(v).all():continue
        v=v[:,[0,2,1]]
        v[:,2]*=-1
        if sum(np.linalg.norm(np.cross(v[i]-v[0],v[i+1]-v[0])) for i in range(1,len(v)-1))<1e-8:continue
        faces.append((v,tuple(int(np.clip(c,0,255)) for c in f['rgb'])))
    allv=np.concatenate([v for v,c in faces]);lo=allv.min(axis=0);hi=allv.max(axis=0)
    if model.get('statueCards'): hi[1]=max(hi[1],model['statueCards']['front']['top'])
    h=hi[1]-lo[1];centre=(lo+hi)/2;centre[1]=lo[1]
    return [( (v-centre)/h,c) for v,c in faces], (hi-lo)/h
def atlas(faces,id,model,art_dirs):
    colours=sorted({c for _,c in faces});side=16;n=math.ceil(math.sqrt(len(colours)));w=n*side
    cards=model.get("statueCards")
    full=max(w,256) if cards else w
    height=w+256 if cards else w
    img=np.zeros((height,full,4),dtype=np.uint8);rng=np.random.default_rng(91)
    for i,c in enumerate(colours):
        x,y=(i%n)*side,(i//n)*side
        noise=rng.normal(0,3,(side,side,1))
        img[y:y+side,x:x+side,:3]=np.clip(np.asarray(c)+noise,0,255).astype(np.uint8)
    img[:w,:w,3]=255
    im=Image.fromarray(img)
    shapes=[]
    for v,c in faces:
        i=colours.index(c);x,y=(i%n)*side,(i//n)*side
        spans=np.ptp(v,axis=0); axes=sorted(range(3),key=lambda k:spans[k],reverse=True)[:2]
        uv=v[:,axes].copy();uv-=uv.min(axis=0);uv/=np.maximum(uv.max(axis=0),1e-9)
        uv=(uv*(side-4)+np.array([x+2,y+2]))/np.array([full,height])
        shapes.append([1]+[(round(float(k),4) or 0) for point,tex in zip(v,uv) for k in (*point,*tex)])
    if cards:
        for i,side in enumerate(['front','side']):
            card=cards[side]; file=card['file']
            path=next((p/file for p in art_dirs if (p/file).exists()),SOURCE/file)
            picture=Image.open(path).convert('RGBA').resize((120,240),Image.Resampling.LANCZOS)
            left=i*128+4; top=w+8
            im.paste(picture,(left,top))
            # two genuinely upright alpha-cutout surfaces intersect at the centre.
            half=card['width']/200.88;lo=card['bottom']/100.44;hi=card['top']/100.44
            verts=[(-half,hi,0),(half,hi,0),(half,lo,0),(-half,lo,0)] if i==0 else [(0,hi,-half),(0,hi,half),(0,lo,half),(0,lo,-half)]
            uv=[(left/full,top/height),((left+120)/full,top/height),((left+120)/full,(top+240)/height),(left/full,(top+240)/height)]
            shapes.append([1]+[(round(c,5) or 0) for v,t in zip(verts,uv) for c in (*v,*t)])
    im.save(DATA/'shaped'/f'{id}.webp','WEBP',quality=83,method=3)
    return shapes
def render(faces,size,yaw,pitch,shared=None):
    w,h=size;S=2;yaw,pitch=map(math.radians,(yaw,pitch))
    forward=np.array([math.sin(yaw)*math.cos(pitch),math.sin(pitch),math.cos(yaw)*math.cos(pitch)])
    right=np.array([math.cos(yaw),0,-math.sin(yaw)]);up=np.cross(forward,right)
    T=np.array([right,up,forward]).T
    allv=np.concatenate([v for v,c in faces])@T;lo=allv.min(0);hi=allv.max(0)
    span=np.maximum(hi-lo,1e-6)
    scale= min(w*.85/span[0],h*.79/span[1]) if shared is None else shared
    centre=(lo[0]+hi[0])/2;bottom=lo[1]
    im=Image.new('RGBA',(w*S,h*S));d=ImageDraw.Draw(im)
    projected=[]
    for v,c in faces:
        p=v@T; p[:,0]=(p[:,0]-centre)*scale*S+w*S/2
        p[:,1]=h*S*.9375-(p[:,1]-bottom)*scale*S
        projected.append((p[:,2].mean(),p,c))
    for _,p,c in sorted(projected,key=lambda f:f[0]):
        pts=[tuple(x[:2]) for x in p]
        d.polygon(pts,fill=(*c,255))
        d.line(pts+[pts[0]],fill=(*tuple(max(0,a-9) for a in c),255),width=max(1,S//2))
    arr=np.asarray(im).copy();rng=np.random.default_rng(35)
    noise=rng.normal(0,3,arr.shape[:2])[:,:,None]
    arr[:,:,:3]=np.clip(arr[:,:,:3].astype(float)+noise*(arr[:,:,3:]/255),0,255).astype('uint8')
    return Image.fromarray(arr).resize(size,Image.Resampling.LANCZOS)
def paint(im,side,cap,path,exact_side=False):
    im=im.crop(im.getchannel('A').getbbox())
    for extent in [side, int(side*.9), int(side*.8),int(side*.7)]:
        if exact_side and extent!=side:break
        scale=extent/max(im.size);small=im.resize(tuple(max(1,round(x*scale)) for x in im.size),Image.Resampling.LANCZOS)
        small.putalpha(small.getchannel('A').point(lambda a:0 if a<=24 else 255 if a>=232 else a))
        for q in [80,70,60,50,40,30,20]:
            small.save(path,'WEBP',quality=q,method=3,alpha_quality=65)
            if path.stat().st_size<=cap:return small
    raise RuntimeError(f'{path}: image over budget')
def main():
    ap=argparse.ArgumentParser(description=__doc__);ap.add_argument('--art-dir',type=Path,action='append',default=[]);ap.add_argument('--source-out',type=Path);ap.add_argument('ids',nargs='*');args=ap.parse_args()
    shape_data=load(SHAPES);lines=LOCALS.read_text().splitlines()
    for source in sorted(SOURCE.glob('*.json')):
        id=source.stem
        if args.ids and id not in args.ids:continue
        model=load(source);faces,dims=norm(model)
        shape_data[id]={'wide':round(float(dims[0]),4),'high':1,'deep':round(float(dims[2]),4),'size':model.get('size',.82),'faces':atlas(faces,id,model,args.art_dir)}
        if 'heading' in model:shape_data[id]['heading']=model['heading']
        own=next((p/f'{id}.png' for p in args.art_dir if (p/f'{id}.png').exists()),None)
        picture=Image.open(own).convert('RGBA') if own else render(faces,(1000,1300),26,12)
        if args.source_out:
            args.source_out.mkdir(parents=True,exist_ok=True)
            picture.save(args.source_out/f'{id}.png')
            scale=min(435/max(dims[0],dims[2]),400)
            for side,yaw in [('front',0),('side',90),('back',180)]:
                render(faces,(512,512),yaw,0,scale).save(args.source_out/f'{id}-{side}.png')
        paint(picture,160,9216,DATA/'local'/f'{id}.webp')
        close=paint(picture,384,28672,DATA/'close/local'/f'{id}.webp')
        paint(picture,192,8704,ROOT/'data/icons/places'/f'{id}.webp',True)
        for n,l in enumerate(lines):
            if f'"id":"{id}"' in l:
                entry=json.loads(l.strip().rstrip(','));entry['a']=round(close.width/close.height,3)
                lines[n]=' '+json.dumps(entry,ensure_ascii=False,separators=(',',':'))+(',' if l.endswith(',') else '')
                break
        else:raise RuntimeError(f'{id} missing from locals')
        print(id, len(faces), tuple(round(float(x),3) for x in dims))
    SHAPES.write_text('{\n'+',\n'.join(' '+json.dumps(k)+': '+json.dumps(v,separators=(',',':')) for k,v in sorted(shape_data.items()))+'\n}\n')
    LOCALS.write_text('\n'.join(lines)+'\n')
if __name__=='__main__':main()
