"""Original procedural textured model based on council survey drawings and completed-project photos."""
from PIL import Image, ImageDraw, ImageFilter
from pathlib import Path
import numpy as np, math, json, random
p=Path(__file__).parent
D=23
rng=np.random.default_rng(14)
faces=[]
def texture(w,h,material='brick',windows=(),trim=True,bands=(),tower=False):
    W,H=max(5,round(w*D)),max(5,round(h*D)); im=Image.new('RGB',(W,H));d=ImageDraw.Draw(im)
    if material=='brick': base=(151,108,82); mortar=(133,110,90); bw,bh=max(4,int(.23*D)),max(2,int(.105*D))
    elif material=='tower': base=(119,115,108);mortar=(131,127,119);bw,bh=6,3
    elif material=='tile': base=(135,85,65);mortar=(112,72,58);bw,bh=5,4
    elif material=='steel': base=(64,69,63);mortar=(61,63,59);bw,bh=6,10
    elif material=='glass': base=(111,129,128);mortar=(68,75,71);bw,bh=32,24
    else: base=(142,137,128);mortar=(132,130,120);bw,bh=7,3
    d.rectangle((0,0,W,H),fill=mortar)
    for j,y in enumerate(range(0,H,bh)):
        for x in range(-(bw//2)*(j%2),W,bw):
            delta=rng.normal(0,9 if material=='brick' else 5); c=tuple(int(np.clip(v+delta,0,255)) for v in base)
            d.rectangle((x+1,y+1,x+bw-1,y+bh-1),fill=c)
    def xy(x,z):return (round(x*D),round((h-z)*D))
    def rect(x0,z0,x1,z1,c):d.rectangle((*xy(x0,z1),*xy(x1,z0)),fill=c)
    if trim and material=='brick':
        rect(0,0,w,.24,(112,82,66));rect(0,h-.26,w,h-.14,(101,73,55));rect(0,h-.14,w,h,(126,91,64))
        for x in np.arange(.17,w,.38):rect(x,h-.58,min(x+.19,w),h-.25,(118,83,58))
    for z in bands:
        rect(0,z,w,z+.17,(112,82,61))
        for x in np.arange(.12,w,.38):rect(x,z+.17,min(x+.17,w),z+.3,(126,94,67))
    for (cx,z,ww,hh,style) in windows:
        x0=cx-ww/2;x1=cx+ww/2; y0=z; y1=z+hh; arch=style in ('arch','door','blind','big')
        col=(61,76,81) if style!='blind' else (117,90,69);frame=(170,152,113); edge=(104,70,49)
        # outer masonry mullion/arch then inner glass panel
        if arch:
            # radius capped for broad lower semicircular arches
            radius=min(ww*.45, hh*.43)
            outer=[*xy(x0-.12,y1+radius*.10),*xy(x1+.12,y1-2*radius-.1)]
            d.rectangle((*xy(x0-.12,y1-radius),*xy(x1+.12,y0-.08)),fill=edge)
            d.pieslice((*xy(x0-.12,y1+.08),*xy(x1+.12,y1-2*radius-.16)),180,360,fill=edge)
            d.rectangle((*xy(x0+.04,y1-radius),*xy(x1-.04,y0+.03)),fill=frame)
            d.pieslice((*xy(x0+.04,y1-.07),*xy(x1-.04,y1-2*radius+.07)),180,360,fill=frame)
            d.rectangle((*xy(x0+.15,y1-radius),*xy(x1-.15,y0+.13)),fill=col)
            d.pieslice((*xy(x0+.15,y1-.19),*xy(x1-.15,y1-2*radius+.16)),180,360,fill=col)
            if style=='big':
                rect(x0+.05,y1-radius-.04,x1-.05,y1-radius+.035,frame)
                for k in [1,2]:rect(x0+ww*k/3-.03,y0+.08,x0+ww*k/3+.03,y1-radius,frame)
        else:
            rect(x0-.07,y0-.05,x1+.07,y1+.05,edge);rect(x0,y0,x1,y1,frame);rect(x0+.09,y0+.09,x1-.09,y1-.09,col)
        if style!='blind':
            rect(cx-.028,y0+.09,cx+.028,y1-(radius*.25 if arch else .09),frame)
            if style not in ('door','big'):rect(x0+.09,y0+hh*.48,x1-.09,y0+hh*.48+.05,frame)
        rect(x0-.07,y0-.09,x1+.07,y0+.015,(151,138,111))
    if tower:
        # 2017 swift tower dark bird openings: sparse irregular accents, not historic ornament.
        for j,z in enumerate(np.arange(.6,h-.3,.59)):
            x=float(rng.uniform(.2,max(.21,w-.45)));rect(x,z,min(x+.19,w-.03),z+.10,(79,67,58))
    a=np.array(im).astype(float);a+=rng.normal(0,2.8,(H,W,1));return Image.fromarray(np.clip(a,0,255).astype('uint8'),'RGB')
def push(points,tex,local_uv=None,tone=1):
    if local_uv is None:local_uv=[(0,1),(1,1),(1,0),(0,0)]
    faces.append(dict(pts=np.array(points,float),tex=tex,uv=np.array(local_uv,float),tone=tone))
def wall(a,b,z0,z1,windows=(),bands=(),material='brick',trim=True,tower=False):
    # a to b viewed from outside; UV up, y back (north is +).
    w=math.dist(a,b);h=z1-z0
    tex=texture(w,h,material,windows,trim,bands,tower)
    push([(*a,z0),(*b,z0),(*b,z1),(*a,z1)],tex)
def box(x0,x1,y0,y1,z0,z1,front=(),right=(),back=(),left=(),bands=(),material='brick',top=True,trim=True):
    wall((x0,y0),(x1,y0),z0,z1,front,bands,material,trim); wall((x1,y0),(x1,y1),z0,z1,right,bands,material,trim)
    wall((x1,y1),(x0,y1),z0,z1,back,bands,material,trim);wall((x0,y1),(x0,y0),z0,z1,left,bands,material,trim)
    if top:push([(x0,y0,z1),(x1,y0,z1),(x1,y1,z1),(x0,y1,z1)],texture(x1-x0,y1-y0,'tile',trim=False),tone=1.06)
def roofquad(pts,material='tile'):
    w=max(math.dist(pts[0],pts[1]),1); d=max(math.dist(pts[1],pts[2]),1)
    push(pts,texture(w,d,material,trim=False),tone=.92)
def gable(x0,x1,y0,y1,eave,ridge,axis='x',light=False):
    if axis=='x':
        yc=(y0+y1)/2
        roofquad([(x0,y0,eave),(x1,y0,eave),(x1,yc,ridge),(x0,yc,ridge)])
        roofquad([(x1,y1,eave),(x0,y1,eave),(x0,yc,ridge),(x1,yc,ridge)])
        for x,ya,yb in [(x0,y1,y0),(x1,y0,y1)]:
            push([(x,ya,eave),(x,yb,eave),(x,yc,ridge)],texture(y1-y0,ridge-eave,'brick',trim=False),[(0,1),(1,1),(.5,0)])
    else:
        xc=(x0+x1)/2
        roofquad([(x0,y1,eave),(x0,y0,eave),(xc,y0,ridge),(xc,y1,ridge)])
        roofquad([(x1,y0,eave),(x1,y1,eave),(xc,y1,ridge),(xc,y0,ridge)])
        for y,xa,xb in [(y0,x0,x1),(y1,x1,x0)]:
            push([(xa,y,eave),(xb,y,eave),(xc,y,ridge)],texture(x1-x0,ridge-eave,'brick',trim=False),[(0,1),(1,1),(.5,0)])
def lower_hall(x0,x1,y0,y1,eave,ridge,south,north):
    box(x0,x1,y0,y1,0,eave,front=south,back=north,left=[(2,.65,2.5,2,'arch')],top=False)
    # Twin pitched halls, side eaves and roof lantern/ribbon skylights.
    gable(x0,x1,y0,y1,eave,ridge)
    yc=(y0+y1)/2
    box(x0+.18,x1-.18,yc-.40,yc+.4,ridge-.1,ridge+.65,front=[(i,.10,.57,.40,'rect') for i in np.arange(.5,x1-x0-.5,.72)],back=[(i,.10,.57,.40,'rect') for i in np.arange(.5,x1-x0-.5,.72)],material='steel',trim=False)
# Ground plan matches 2013 council Stage C drawings pp82–86 (~35.5m wide and 20.5m deep).
# Front faces south; taller triple engine hall east, projecting annex and chimney to west of its façade.
lower_hall(-17.6,-5.5,-.9,9.5,5.5,7.65,[(2.6,.8,2.5,2.1,'big'),(6.0,.8,2.5,2.1,'big')],[(2.1,.4,3.0,3.45,'arch'),(6.0,.4,3.0,3.45,'door'),(10.0,.4,2.95,3.45,'arch')])
# south boiler block projects further than turbine room; parallel roof ridges in two rows.
lower_hall(-5.5,6.0,-5.8,9.5,5.6,8.1,[(2.4,1.35,1.35,.9,'rect'),(4.8,1.35,1.35,.9,'rect'),(7.3,1.35,1.35,.9,'rect')],[(2.2,.2,3.0,3.65,'big'),(5.8,.2,3.0,3.65,'door'),(9.3,.2,3.0,3.65,'big')])
# low west/south wing, sloping tile roof and modest entrance.
box(-9.8,-5.5,-5.8,-.9,0,4.3,front=[(2,.1,1.55,2.6,'door')],top=False);gable(-9.8,-5.5,-5.8,-.9,4.3,5.4)
box(-5.8,6.0,-10.1,-5.8,0,3.75,front=[(3.0,.2,1.45,2.4,'door')],top=False)
roofquad([(-5.8,-10.1,3.75),(6,-10.1,3.75),(6,-5.8,5.5),(-5.8,-5.8,5.5)])
# Main triple engine house: ground-floor large arches, upper 5 narrow arched sash bays on long elevations.
x0,x1=6,17.6;y0,y1=-3.6,6.9;e=12.0
upper5=[(x,.0,1,1,'rect') for x in []]
south=[(x,7.2,1.13,3.0,'arch') for x in np.linspace(1.35,10.25,5)] + [(2.3,.4,2.8,4.2,'big'),(7.3,.4,3.15,4.2,'big')]
north=[(x,7.2,1.13,3.0,'arch') for x in np.linspace(1.35,10.25,5)] + [(2.3,.4,2.5,2.5,'rect'),(7.3,.4,2.6,2.5,'rect')]
east=[(x,7.1,1.2,3.2,'arch') for x in np.linspace(1.35,9.15,4)]+[(5.25,.5,3.55,4.5,'big')]
west=[(x,7.1,1.2,3.2,'arch') for x in np.linspace(1.35,9.15,4)]
box(x0,x1,y0,y1,0,e,south,east,north,west,bands=(5.6,),top=False)
# actual jerkinhead/pagoda roof: lower hipped skirt meets upper gable and tiled top; triangular end glazing.
ix=.25;iy=.22
a,b,c,d=x0-.25,x1+.25,y0-.25,y1+.25
ax,bx=a+2.15,b-2.15;cy,dy=c+2.15,d-2.15;z=13.9
roofquad([(a,c,e),(b,c,e),(bx,cy,z),(ax,cy,z)])
roofquad([(b,c,e),(b,d,e),(bx,dy,z),(bx,cy,z)])
roofquad([(b,d,e),(a,d,e),(ax,dy,z),(bx,dy,z)])
roofquad([(a,d,e),(a,c,e),(ax,cy,z),(ax,dy,z)])
mid=(cy+dy)/2; rr=16.8
roofquad([(ax,cy,z),(bx,cy,z),(bx,mid,rr),(ax,mid,rr)])
roofquad([(bx,dy,z),(ax,dy,z),(ax,mid,rr),(bx,mid,rr)])
for x,ya,yb in [(ax,dy,cy),(bx,cy,dy)]:
    t=texture(dy-cy,rr-z,'glass',trim=False)
    dr=ImageDraw.Draw(t);W,H=t.size
    dr.line([(W//2,0),(W//2,H)],fill=(178,163,131),width=5)
    dr.line([(W//4,H//2),(W*3//4,H//2)],fill=(178,163,131),width=4)
    dr.line([(0,H),(W//2,0),(W,H)],fill=(176,156,121),width=4)
    push([(x,ya,z),(x,yb,z),(x,mid,rr)],t,[(0,1),(1,1),(.5,0)])
# north kitchen extension: modern grey-brown brick low zinc roof
box(6,17.6,6.9,9.5,0,4.1,back=[(2,1.3,2.1,1.4,'rect'),(6.4,1.3,2.2,1.4,'rect'),(10,.1,1.2,2.4,'door')],right=[(1.15,2.4,1.0,.9,'arch')],material='tower',top=False)
roofquad([(6,6.9,4.4),(17.6,6.9,4.4),(17.6,9.5,4.1),(6,9.5,4.1)],'steel')
# Distinctive flat-topped tapering swift tower (reinstated on pre-existing chimney plinth).
cx,cy=-4.4,-8.0
box(cx-2.1,cx+2.1,cy-2.1,cy+2.1,0,6.15,front=[(2.1,.1,.9,1.5,'arch')],top=False)
def frustum(cx,cy,w0,w1,z0,z1,material='tower',holes=False):
    a=[(cx-w0/2,cy-w0/2,z0),(cx+w0/2,cy-w0/2,z0),(cx+w0/2,cy+w0/2,z0),(cx-w0/2,cy+w0/2,z0)]
    b=[(cx-w1/2,cy-w1/2,z1),(cx+w1/2,cy-w1/2,z1),(cx+w1/2,cy+w1/2,z1),(cx-w1/2,cy+w1/2,z1)]
    for i in range(4):
        j=(i+1)%4;push([a[i],a[j],b[j],b[i]],texture(w0,z1-z0,material,trim=False,tower=holes))
    roofquad(b,material)
frustum(cx,cy,4.3,4.65,6.1,6.48,'brick');frustum(cx,cy,4.65,2.15,6.48,7.28,'tile');frustum(cx,cy,2.15,1.02,7.28,18.7,'tower',True);frustum(cx,cy,1.07,1.07,18.7,18.82,'tower')
# Genuine modern viewing gallery: understated horizontal dark steel strip and open railings
def railing(x0,x1,y,z):
    box(x0,x1,y-.05,y+.05,z,z+.07,material='steel',top=True,trim=False)
    box(x0,x1,y-.05,y+.05,z+.95,z+1.02,material='steel',top=True,trim=False)
    for x in np.arange(x0+.05,x1,.38): box(x,x+.055,y-.05,y+.05,z,z+.98,material='steel',top=False,trim=False)
box(6,17.6,-4.95,-3.59,5.6,5.83,material='steel',trim=False)
railing(6,17.6,-4.95,5.83)
# East-end exterior viewing gallery and round open steel escape stair (as-built photograph).
box(17.6,19.55,3.7,5.0,5.6,5.83,material='steel',trim=False)
# compact cylindrical stair: central post, radial treads and thin guardrails, no enclosing wall.
scx,scy=19.65,4.25; rad=1.00
box(scx-.065,scx+.065,scy-.065,scy+.065,0,6.85,material='steel',trim=False)
steel=Image.new('RGB',(16,16),(61,65,62))
N=18
def ringpoint(a,r,z):return (scx+math.cos(a)*r,scy+math.sin(a)*r,z)
for i in range(N):
    a=2*math.pi*i/N*1.45; b=2*math.pi*(i+1)/N*1.45; z=.12+i*5.55/N
    push([ringpoint(a,.12,z),ringpoint(a,rad,z),ringpoint(b,rad,z),ringpoint(b,.12,z)],steel)
    # thin rail post at every tread
    box(scx+math.cos(a)*rad-.025,scx+math.cos(a)*rad+.025,scy+math.sin(a)*rad-.025,scy+math.sin(a)*rad+.025,z,z+1.05,material='steel',top=False,trim=False)
    push([ringpoint(a,rad,z+1),ringpoint(b,rad,z+1+5.55/N),ringpoint(b,rad,z+1.06+5.55/N),ringpoint(a,rad,z+1.06)],steel)
# geometry and atlas pack; normalized mesh coordinates (x,upright,-y), app +z front.
# Shelf packing fixed 2048w; for numerous tiny rail faces use atlas dedupe.
atlasw=2048; sx=sy=row=0; placements={}; texes=[]
for f in faces:
    tex=f['tex']; key=(tex.size,tex.tobytes()) if min(tex.size)<9 else id(tex)
    if key in placements:f['box']=placements[key];continue
    W,H=tex.size; pad=3
    if sx+W+pad*2>atlasw:sx=0;sy+=row;row=0
    boxcoords=(sx+pad,sy+pad,W,H);f['box']=boxcoords;placements[key]=boxcoords;texes.append((boxcoords,tex));sx+=W+pad*2;row=max(row,H+pad*2)
atlash=sy+row
atlas=Image.new('RGB',(atlasw,atlash),(110,92,77))
for (x,y,w,h),tex in texes:
    atlas.paste(tex,(x,y));atlas.paste(tex.crop((0,0,1,h)).resize((3,h)),(x-3,y));atlas.paste(tex.crop((w-1,0,w,h)).resize((3,h)),(x+w,y));atlas.paste(tex.crop((0,0,w,1)).resize((w,3)),(x,y-3));atlas.paste(tex.crop((0,h-1,w,h)).resize((w,3)),(x,y+h))
atlas.resize((1024,round(atlash/2)),Image.Resampling.LANCZOS).save(p/'engine-house.webp','WEBP',quality=78,method=5)
verts=np.concatenate([f['pts'] for f in faces]);lo=verts.min(0);hi=verts.max(0);height=hi[2]-lo[2];center=(lo+hi)/2;center[2]=lo[2]
mesh=[]
for f in faces:
    v=(f['pts']-center)/height;v=v[:,[0,2,1]];v[:,2]*=-1
    x,y,w,h=f['box'];uv=f['uv']*np.array([w-1,h-1])+[x+.5,y+.5];uv/=np.array([atlasw,atlash])
    mesh.append([f['tone']]+[round(float(c),5) for pt,t in zip(v,uv) for c in (*pt,*t)])
shape={'wide':round((hi[0]-lo[0])/height,5),'deep':round((hi[1]-lo[1])/height,5),'high':1,'heading':168,'size':1.0,'faces':mesh}
(p/'shape.json').write_text(json.dumps(shape,separators=(',',':'))+'\n')
# Orthographic texture renderer: inverse affine mapping of each face over a transparent mask.
def render(size,yaw,pitch,scale=None):
    yaw,pitch=math.radians(yaw),math.radians(pitch); W,H=size
    R=np.array([math.cos(yaw),math.sin(yaw),0]);F=np.array([math.sin(yaw)*math.cos(pitch),-math.cos(yaw)*math.cos(pitch),math.sin(pitch)]);U=np.cross(F,R);U/=np.linalg.norm(U)
    T=np.stack([R,U,F],axis=1); v=verts@T
    if not scale:scale=min(.89*W/np.ptp(v[:,0]),.82*H/np.ptp(v[:,1]))
    cen=(v[:,0].min()+v[:,0].max())/2;bottom=v[:,1].min()
    im=Image.new('RGBA',(W,H))
    projected=[]
    for f in faces:
        q=f['pts']@T; q[:,0]=(q[:,0]-cen)*scale+W/2;q[:,1]=H*.925-(q[:,1]-bottom)*scale
        # Fan triangulation matches runtime; prevents extrapolation across hipped trapezoids.
        for k in range(1,len(q)-1):
            ix=[0,k,k+1]; sub=dict(f);sub['pts']=f['pts'][ix];sub['uv']=f['uv'][ix]
            projected.append((q[ix,2].mean(),q[ix],sub))
    for _,q,f in sorted(projected,key=lambda i:i[0]):
        pts=q[:,:2]
        if abs(np.cross(pts[1]-pts[0],pts[2]-pts[0]))<.05:continue
        # crop local output to projected face bbox and compute inverse texture transform
        l,t=np.floor(pts.min(0)).astype(int);r,b=np.ceil(pts.max(0)).astype(int)+1
        l=max(0,l);t=max(0,t);r=min(W,r);b=min(H,b)
        if r<=l or b<=t:continue
        tex=f['tex'];uv=f['uv']*np.array([tex.width-1,tex.height-1])
        local=pts-np.array([l,t]);mat=np.column_stack([local,np.ones(len(local))]);c=np.linalg.lstsq(mat,uv,rcond=None)[0].T
        patch=tex.transform((r-l,b-t),Image.Transform.AFFINE,tuple(c.flatten()),Image.Resampling.BICUBIC).convert('RGBA')
        norm=np.cross(f['pts'][1]-f['pts'][0],f['pts'][2]-f['pts'][0]);norm=norm/max(np.linalg.norm(norm),1e-6)
        mult=.88+.12*abs(np.dot(norm,[-.3,-.6,.75]))
        arr=np.array(patch);arr[:,:,:3]=np.clip(arr[:,:,:3].astype(float)*mult,0,255).astype('uint8');patch=Image.fromarray(arr)
        mask=Image.new('L',patch.size);ImageDraw.Draw(mask).polygon([tuple(i) for i in local],fill=255);patch.putalpha(mask); im.alpha_composite(patch,(l,t))
    return im
scale=512*.89/(hi[0]-lo[0])
for name,yaw in [('front',0),('side',90),('back',180)]:render((512,512),yaw,0,scale).save(p/('engine-house-'+name+'.png'))
render((1100,950),22,14).save(p/'engine-house.png')
print('shape',len(mesh),'faces, atlas',atlas.size,'model dimensions',hi-lo)
