#!/usr/bin/env python3
"""Original architectural model of the two curved Edwardian Woodford Broadway parades.
The OSM outlines are the massing; the public Redbridge appraisal and project photos
guide the three-storey brick/cream facades, cornices, oriels and parapets. Shop fasciae
are deliberately unlettered: the businesses are separately mapped.
"""
import json, math, random
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw

ROOT=Path(__file__).resolve().parents[1]
DATA=ROOT/'data/places-map'
SOURCE=ROOT/'scripts/woodford-broadway/footprints.json'
SHAPES=ROOT/'places-map/data/shapes.json'
LOCALS=ROOT/'places-map/data/locals.json'
TILEW,TILEH=80,144
STYLE=[(151,80,58),(154,91,67),(173,102,74),(144,77,67)]
SIGNS=[(43,75,69),(76,62,59),(51,65,87),(112,72,56)]
CREAM=(226,213,181)
FRONT={299027553:{0,1,2},975591955:{2},975591956:{8},975591958:{2},975591959:{5},975591960:{2,3},975591961:{3},299027550:set(range(8)),689664893:{2,3}}

def atlas():
    rng=random.Random(184)
    im=Image.new('RGB',(TILEW*6,TILEH))
    d=ImageDraw.Draw(im)
    for i,brick in enumerate(STYLE+[(154,95,71),(112,74,61)]):
        x=i*TILEW
        d.rectangle((x,0,x+TILEW-1,TILEH-1),fill=brick)
        # Faint masonry joints, not a phototexture.
        for y in range(4,144,6):
            d.line((x,y,x+79,y),fill=tuple(v-12 for v in brick))
            for a in range(x+(5 if y%12 else 0),x+80,12):
                d.line((a,y-5,a,y),fill=tuple(v-9 for v in brick))
        if i==5:
            # The muted terracotta/slate roof sheet.
            d.rectangle((x,0,x+79,143),fill=(110,82,69))
            for y in range(0,144,7):
                d.line((x,y,x+79,y),fill=(79,63,57))
                for a in range(x+(5 if y%14 else 0),x+79,11):
                    d.line((a,y,a,y+6),fill=(96,71,62))
            continue
        if i==4: # quiet rear/party wall glazing
            for y in (15,52,92):
                for a in (13,47):
                    d.rectangle((x+a,y,x+a+15,y+24),fill=(95,82,72))
                    d.rectangle((x+a+2,y+2,x+a+13,y+21),fill=(135,167,163))
                    d.line((x+a+8,y+2,x+a+8,y+21),fill=(222,219,196))
            continue
        # The strongly horizontal Edwardian cornices and arched window trim.
        for y,h in [(0,7),(10,3),(44,4),(85,5)]:
            d.rectangle((x,y,x+79,y+h),fill=CREAM)
            d.line((x,y+h,x+79,y+h),fill=(150,121,95))
        for a in range(x+4,x+79,11):
            d.rectangle((a,8,a+4,12),fill=(206,188,159))
        for j,y in enumerate((14,51)):
            bays=[(9,17),(30,20),(54,17)] if i!=1 else [(7,20),(30,20),(53,20)]
            if i%2==0 and j==1:
                d.polygon([(x+6,y+2),(x+74,y+2),(x+69,y+31),(x+11,y+31)],fill=(210,200,177))
            for a,w in bays:
                d.rectangle((x+a-3,y-2,x+a+w+2,y+25),fill=CREAM)
                d.arc((x+a-3,y-8,x+a+w+2,y+9),180,360,fill=(245,233,204),width=3)
                d.rectangle((x+a,y,x+a+w-1,y+22),fill=(75,100,102))
                d.rectangle((x+a+2,y+3,x+a+w-3,y+8),fill=(147,174,172))
                d.line((x+a+w//2,y,x+a+w//2,y+22),fill=(233,230,208),width=2)
                d.line((x+a,y+10,x+a+w-1,y+10),fill=(221,218,200),width=2)
                d.rectangle((x+a-3,y+23,x+a+w+2,y+25),fill=(237,225,200))
            if j==1:
                d.line((x+8,y+30,x+73,y+30),fill=(50,52,44),width=2)
                for a in range(9,73,6):
                    d.line((x+a,y+24,x+a,y+30),fill=(58,58,49))
        # Ground-floor shop window, blank fascia, pilasters and fanlight.
        d.rectangle((x,91,x+79,143),fill=(123,84,67))
        d.rectangle((x+4,96,x+75,109),fill=SIGNS[i])
        d.rectangle((x+4,95,x+75,97),fill=(237,220,188))
        d.rectangle((x+5,111,x+74,135),fill=(68,87,87))
        for a in (9,30,53):
            d.rectangle((x+a,114,x+a+17,131),fill=(144,168,163))
            d.line((x+a,129,x+a+17,121),fill=(179,192,181),width=2)
        d.rectangle((x+31,111,x+48,141),fill=SIGNS[i])
        d.rectangle((x+34,114,x+45,131),fill=(106,139,137))
        d.rectangle((x+3,109,x+7,142),fill=(217,204,175))
        d.rectangle((x+73,109,x+77,142),fill=(217,204,175))
        d.rectangle((x+6,136,x+73,142),fill=(61,67,62))
        # Mild wear and colour variation across the illustrated facade.
    arr=np.array(im).astype(np.int16)
    noise=np.random.default_rng(18).integers(-3,4,size=(TILEH,TILEW*6,1))
    return Image.fromarray(np.clip(arr+noise,0,255).astype(np.uint8))

def inside(p,poly):
    x,z=p;hit=False
    for (a,b),(c,d) in zip(poly,poly[1:]+poly[:1]):
        if (b>z)!=(d>z) and x<(c-a)*(z-b)/(d-b)+a:hit=not hit
    return hit

def cross(a,b,c):
    return (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])

def triangles(poly):
    # Ear clipping preserves the actual re-entrant rear service wings.
    area=sum(a[0]*b[1]-b[0]*a[1] for a,b in zip(poly,poly[1:]+poly[:1]))
    p=poly[:] if area>0 else poly[::-1]
    out=[]
    while len(p)>3:
        for i in range(len(p)):
            a,b,c=p[i-1],p[i],p[(i+1)%len(p)]
            if cross(a,b,c)<1e-6:continue
            if any(min(cross(a,b,q),cross(b,c,q),cross(c,a,q))>=-1e-7 for q in p if q not in (a,b,c)):continue
            out.append([a,b,c]);del p[i];break
        else: raise ValueError(f'Cannot triangulate roof: {p}')
    out.append(p)
    return out

def model(g):
    t=math.radians(g['heading']);co,si=math.cos(t),math.sin(t); K=111200*math.cos(math.radians(51.65))
    lon,lat=g['centre']
    def local(p):
        e=(p[0]-lon)*K;s=(lat-p[1])*111200
        return (e*co-s*si,e*si+s*co)
    faces=[]
    def add(pts,tile,shade=1,uv=None):
        # UVs are top-left oriented at runtime. Avoid sampling an adjacent tile.
        if uv is None:
            uv=[(0,0),(1,0),(1,1),(0,1)] if len(pts)==4 else [(0,1),(.5,0),(1,1)]
        faces.append((shade,pts,[((tile*TILEW+2+u*(TILEW-4))/(TILEW*6),(2+v*(TILEH-4))/TILEH) for u,v in uv]))
    def mix(a,b,u):return (a[0]+u*(b[0]-a[0]),a[1]+u*(b[1]-a[1]))
    def xyz(a,h):return (a[0],h,a[1])
    ix=0
    for b in g['buildings']:
        poly=[local(p) for p in b['points']];h=b['height']
        for i,(a,c) in enumerate(zip(poly,poly[1:]+poly[:1])):
            length=math.dist(a,c);front=i in FRONT.get(b['way'],set())
            count=max(1,round(length/(5.7 if front else 9)))
            dx,dz=c[0]-a[0],c[1]-a[1];mid=mix(a,c,.5)
            normal=(-dz/length,dx/length)
            if not inside((mid[0]+normal[0]*.25,mid[1]+normal[1]*.25),poly):normal=(-normal[0],-normal[1])
            # All facade bays follow the true curved outer walls.
            for j in range(count):
                p,q=mix(a,c,j/count),mix(a,c,(j+1)/count);tile=ix%4 if front else 4
                if front:ix+=1
                # Atlas reads left to right from outside of the building.
                add([xyz(p,h),xyz(q,h),xyz(q,0),xyz(p,0)],tile,1 if front else .88)
                if not front or h<6:continue
                # Individual hipped attic ranges behind the decorated parapet.
                inset=min(2.9,length/count*.46)
                pr=(p[0]+normal[0]*inset,p[1]+normal[1]*inset)
                qr=(q[0]+normal[0]*inset,q[1]+normal[1]*inset)
                if not all(inside(mix(pr,qr,u),poly) for u in (.2,.5,.8)):continue
                r0,r1=mix(pr,qr,.15),mix(pr,qr,.85);ridge=h+1.65
                add([xyz(p,h),xyz(q,h),xyz(r1,ridge),xyz(r0,ridge)],5,.96)
                add([xyz(r0,ridge),xyz(r1,ridge),xyz(qr,h),xyz(pr,h)],5,.87)
                add([xyz(p,h),xyz(r0,ridge),xyz(pr,h)],5,.9)
                add([xyz(qr,h),xyz(r1,ridge),xyz(q,h)],5,.9)
                if ix%3==0:
                    # A triangular cream crest on alternating parapets, as on
                    # the documented Edwardian elevations. Its roof slopes are real.
                    gp,gq=mix(p,q,.08),mix(p,q,.92);gm=mix(p,q,.5)
                    add([xyz(gp,h),xyz(gm,h+1.25),xyz(gq,h)],tile,1,[(.05,.075),(.5,.025),(.95,.075)])
        for tri in triangles(poly):
            add([xyz(a,h) for a in tri],5,.84)
    # Normalize exactly as the existing landmark mesh format expects.
    allv=np.array([p for _,pts,_ in faces for p in pts]);lo=allv.min(0);hi=allv.max(0)
    height=hi[1];centre=(lo+hi)*.5;centre[1]=0
    outline=[[(local(q)[0]-centre[0])/height,(local(q)[1]-centre[2])/height] for q in g['outline']]
    return [(shade,[(np.array(p)-centre)/height for p in pts],uv) for shade,pts,uv in faces], (hi-lo)/height, outline

def painted(faces,sheet,yaw=14,pitch=14):
    # Orthographic original illustrated render using the same texture and mesh.
    y,p=map(math.radians,(yaw,pitch))
    fw=np.array([math.sin(y)*math.cos(p),math.sin(p),math.cos(y)*math.cos(p)])
    rt=np.array([math.cos(y),0,-math.sin(y)]);up=np.cross(fw,rt)
    T=np.array([rt,up,fw]).T
    points=np.array([q for _,v,_ in faces for q in v])@T;lo=points.min(0);hi=points.max(0)
    span=hi-lo;scale=min(1120/span[0],420/span[1]);w=math.ceil(span[0]*scale)+12;h=math.ceil(span[1]*scale)+12
    px=[]
    for shade,pts,uv in faces:
        p=np.array(pts)@T;z=p[:,2].mean()
        p[:,0]=(p[:,0]-lo[0])*scale+6;p[:,1]=(hi[1]-p[:,1])*scale+6
        px.append((z,shade,p,np.array(uv)*[sheet.width,sheet.height]))
    result=Image.new('RGBA',(w,h))
    for z,shade,p,uv in sorted(px,key=lambda f:f[0]):
        for i in range(1,len(p)-1):
            tri=[0,i,i+1];a=p[tri,:2];b=uv[tri];X=np.c_[a,np.ones(3)]
            if abs(np.linalg.det(X))<1e-4:continue
            m=np.linalg.solve(X,b).T.ravel()
            box=[int(x) for x in [max(0,math.floor(a[:,0].min())),max(0,math.floor(a[:,1].min())),min(w,math.ceil(a[:,0].max())+1),min(h,math.ceil(a[:,1].max())+1)]]
            if box[2]<=box[0] or box[3]<=box[1]:continue
            off=np.array(box[:2]);m[2]+=m[0]*off[0]+m[1]*off[1];m[5]+=m[3]*off[0]+m[4]*off[1]
            sz=(box[2]-box[0],box[3]-box[1]);patch=sheet.transform(sz,Image.Transform.AFFINE,m,Image.Resampling.BILINEAR)
            if shade<1:patch=patch.point(lambda x:round(x*shade))
            mask=Image.new('L',sz);ImageDraw.Draw(mask).polygon([tuple(q-off) for q in a],fill=255)
            result.paste(patch,tuple(box[:2]),mask)
    return result.crop(result.getbbox())

def save_fit(im,path,side,cap):
    s=side/max(im.size);im=im.resize(tuple(round(x*s) for x in im.size),Image.Resampling.LANCZOS)
    for q in (84,74,64,54,44,34,24):
        im.save(path,'WEBP',quality=q,method=5,alpha_quality=75)
        if path.stat().st_size<=cap:return im
    raise RuntimeError(f'{path} exceeds its image budget')

def main():
    sheet=atlas();shapes=json.loads(SHAPES.read_text());lines=LOCALS.read_text().splitlines()
    for id,g in json.loads(SOURCE.read_text()).items():
        faces,dims,outline=model(g)
        sheet.save(DATA/'shaped'/f'{id}.webp','WEBP',quality=76,method=5)
        shapes[id]={'heading':g['heading'],'wide':round(float(dims[0]),5),'high':1,'deep':round(float(dims[2]),5),'size':.82,'footprint':[[round(v,5) for v in q] for q in outline],'faces':[[shade]+[round(float(n),5) for p,t in zip(pts,uv) for n in (*p,*t)] for shade,pts,uv in faces]}
        image=painted(faces,sheet,yaw=16 if g['heading']>0 else -16,pitch=22)
        save_fit(image,DATA/'local'/f'{id}.webp',160,9216)
        close=save_fit(image,DATA/'close/local'/f'{id}.webp',384,28672)
        save_fit(image,ROOT/'data/icons/places'/f'{id}.webp',192,8704)
        for i,line in enumerate(lines):
            if f'"id":"{id}"' in line:
                m=json.loads(line.strip().rstrip(','));m['a']=round(close.width/close.height,3)
                lines[i]=' '+json.dumps(m,ensure_ascii=False,separators=(',',':'))+(',' if line.endswith(',') else '');break
        print(id,len(faces),dims,close.size)
    SHAPES.write_text('{\n'+',\n'.join(' '+json.dumps(k)+': '+json.dumps(v,separators=(',',':')) for k,v in sorted(shapes.items()))+'\n}\n')
    LOCALS.write_text('\n'.join(lines)+'\n')
if __name__=='__main__':main()
