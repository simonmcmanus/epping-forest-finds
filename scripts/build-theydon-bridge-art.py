#!/usr/bin/env python3
"""Rasterise the original station footbridge meshes (no source photo pixels).

Each elevation uses the same scale and baseline for all three sides. The
dimensions are approximate visual massing based on measured OSM deck spans
and the photographed station bridges, not a structural survey.
"""
import json
import math
import subprocess
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw

ROOT=Path(__file__).resolve().parents[1]
OUT=ROOT/'assets/towns/landmarks'
DIMENSIONS={
    'public':dict(deck=5.5, w=.91, over=8.05, foot=0, width=1.6, run=6.4,
                  thick=.28, post=.16, wall=1.8, rail=0),
    'lattice':dict(deck=4.8, w=.83, over=4.55, foot=0, width=1.5, run=5.2,
                  thick=.20, post=.10, wall=1.20, rail=0),
}

def model(kind):
    code=f"""import {{stationBridgeFaces}} from './places-map/src/station-footbridges.js';
console.log(JSON.stringify(stationBridgeFaces({json.dumps(kind)},{json.dumps(DIMENSIONS[kind])})));"""
    return json.loads(subprocess.check_output(['node','--input-type=module','-e',code],cwd=ROOT))

def render(faces,w,h,angle,pitch,scale=None):
    # Source axes a,q,h -> x,y,z = width,height,depth.
    angle,pitch=map(math.radians,(angle,pitch))
    fwd=np.array([math.sin(angle)*math.cos(pitch), math.sin(pitch), math.cos(angle)*math.cos(pitch)])
    right=np.array([math.cos(angle),0,-math.sin(angle)]); up=np.cross(fwd,right)
    T=np.array([right,up,fwd]).T
    pts=np.array([p for face in faces for p in face['pts']])[:,[0,2,1]]@T
    lo,hi=pts.min(0),pts.max(0)
    if scale is None:scale=min(.85*w/(hi[0]-lo[0]),.76*h/(hi[1]-lo[1]))
    S=3
    im=Image.new('RGBA',(w*S,h*S))
    d=ImageDraw.Draw(im); projected=[]
    for face in faces:
        p=np.array(face['pts'])[:,[0,2,1]]@T
        depth=p[:,2].mean()
        p[:,0]=(p[:,0]-(lo[0]+hi[0])/2)*scale*S+w*S/2
        p[:,1]=h*S*.89-(p[:,1]-lo[1])*scale*S
        rgb=tuple(round(int(face['col'][j:j+2],16)*face['shade']) for j in (1,3,5))
        projected.append((depth,p,rgb))
    for _,p,rgb in sorted(projected,key=lambda item:item[0]):
        xy=[tuple(q[:2]) for q in p]
        d.polygon(xy,fill=(*rgb,255))
    arr=np.array(im).astype(np.int16)
    noise=np.random.default_rng(61).integers(-2,3,size=(h*S,w*S,1))
    arr[:,:,:3]=np.clip(arr[:,:,:3]+noise*(arr[:,:,3:]/255),0,255)
    return Image.fromarray(arr.astype('uint8')).resize((w,h),Image.Resampling.LANCZOS)

def main():
    OUT.mkdir(parents=True,exist_ok=True)
    for kind,dims in DIMENSIONS.items():
        faces=model(kind)
        id='bridge-theydon-bois-'+('platform' if kind=='lattice' else kind)
        allpts=np.array([p for face in faces for p in face['pts']])
        scale=min(440/max(np.ptp(allpts,axis=0)[:2]),380/np.ptp(allpts,axis=0)[2])
        for name,angle in [('front',0),('side',90),('back',180)]:
            render(faces,512,512,angle,0,scale).save(OUT/f'{id}-{name}.png',optimize=True)
        render(faces,1300,1000,-22 if kind=='lattice' else 158,18).save(OUT/f'{id}.png',optimize=True)
        print(id,len(faces), 'four original transparent renders')
if __name__=='__main__':main()
