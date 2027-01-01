"""Independent, deterministic architectural illustration of St Mary's South Woodford.
The plan is the OSM 58960422 outline at heading +112, measured in metres.
All wall colours, brickwork, tracery and roof surfaces are drawn here rather
than sampled from source photography. Heights are approximate from photographs.
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont, ImageFilter
import numpy as np, math, random, io, json
OUT=Path('deliverables'); OUT.mkdir(exist_ok=True)
A=OUT/'assets/towns/landmarks'; A.mkdir(parents=True,exist_ok=True)
D=OUT/'data/places-map'; (D/'shaped').mkdir(parents=True,exist_ok=True); (D/'close').mkdir(parents=True,exist_ok=True)
I=OUT/'data/icons/places'; I.mkdir(parents=True,exist_ok=True)
SEED=1703; rng=random.Random(SEED); nrng=np.random.default_rng(SEED)
HEIGHT=18.8; FOOT=[(-8.95,-13.04),(-9.34,8.82),(-11.05,8.86),(-11.9,9.64),(-11.88,11.03),(-10.93,11.82),(-9.65,11.73),(-8.98,11.03),(-9.2,18.16),(11.89,18.36),(11.9,9.22),(9.0,9.22),(9.01,-13.02),(3.1,-13.02),(3.11,-18.16),(-3.66,-18.36),(-3.85,-13.06)]
TEX=[]; FAC=[]
def texture(name,im): TEX.append((name,im.convert('RGB'))); return len(TEX)-1
def solid(name,col): return texture(name,Image.new('RGB',(64,64),col))
def brick(w,h,colour=(132,75,59),bw=13,bh=5,mortar=(136,119,98),variation=17):
    a=np.zeros((h,w,3),np.uint8); a[:]=mortar
    d=Image.fromarray(a);p=ImageDraw.Draw(d)
    for j,y in enumerate(range(0,h,bh)):
        for x in range(-bw//2 if j%2 else 0,w,bw):
            off=rng.gauss(0,variation); stain=rng.uniform(-6,6)
            c=tuple(int(max(0,min(255,v+off+stain))) for v in colour)
            p.rectangle((x+1,y+1,x+bw-2,min(h-1,y+bh-1)),fill=c)
            if rng.random()<.12:p.line((x+1,y+1,x+bw-2,y+1),fill=tuple(max(0,v-12) for v in c))
    a=np.asarray(d,dtype=np.float32)
    Y,X=np.mgrid[0:h,0:w]; low=3*np.sin(X/32)+5*np.sin(Y/43)+nrng.normal(0,2.4,(h,w))
    a=np.clip(a+low[:,:,None],0,255).astype(np.uint8)
    return Image.fromarray(a)
def pointed(x,y,w,h,base=.28):
    """Symmetrical pointed Gothic arch; vertical jambs and arch upper segment."""
    x0=x-w/2;x1=x+w/2; spring=y+h*base
    # actual ogee-like double arc outline; apex y; dense 24 samples, smooth sill
    left=[]; right=[]
    for k in range(16):
        u=k/15;left.append((x0+(w/2)*(u**1.62),spring-(spring-y)*u));right.append((x1-(w/2)*(u**1.62),spring-(spring-y)*u))
    return [(x0,y+h),*left,*right[::-1],(x1,y+h)]
def mask_poly(im,path):
    m=Image.new('L',im.size,0);ImageDraw.Draw(m).polygon(path,fill=255);return m
def arch(d,x,y,w,h,frame='#b5a184',glass='#405559',border=3,base=.28,cols=3,rows=8,louvre=False):
    p=pointed(x,y,w,h,base);d.polygon(p,fill=frame)
    q=pointed(x,y+border,w-2*border,h-border*2,base);d.polygon(q,fill=glass)
    # lines clipped in glass shape by using separate mask in caller where desired; narrow bars entirely within arch.
    spring=y+h*base
    for i in range(1,cols):
        xx=x-w/2+border+(w-2*border)*i/cols
        d.line((xx,spring-1,xx,y+h-border),fill='#b2b39c' if not louvre else '#423d33',width=1)
    for j in range(1,rows):
        yy=spring+(y+h-border-spring)*j/rows
        d.line((x-w/2+border+1,yy,x+w/2-border-1,yy),fill='#9a9b83' if not louvre else '#bcb2a1',width=1 if not louvre else 2)
    d.line((x-w/2-1,y+h+1,x+w/2+1,y+h+1),fill='#b6ad96',width=2)
def rect_window(d,box,cols=2,rows=3):
    x,y,X,Y=box;d.rectangle((x-2,y-2,X+2,Y+2),fill='#7a7464');d.rectangle((x,y,X,Y),fill='#b3bbae');d.rectangle((x+2,y+2,X-2,Y-2),fill='#53646b')
    for i in range(1,cols):xx=int(x+(X-x)*i/cols);d.line((xx,y,xx,Y),fill='#b4bcb1',width=2)
    for i in range(1,rows):yy=int(y+(Y-y)*i/rows);d.line((x,yy,X,yy),fill='#b4bcb1',width=2)
    d.rectangle((x-2,Y+1,X+2,Y+3),fill='#b2a996')
def copper(w=300,h=300):
    a=nrng.normal(0,2,(h,w,1))+np.array([132,166,144]);Y,X=np.mgrid[0:h,0:w];a+=3*np.sin(X/22)[:,:,None]+4*np.sin(Y/42)[:,:,None]
    im=Image.fromarray(np.clip(a,0,255).astype(np.uint8));p=ImageDraw.Draw(im)
    for x in range(5,w,22):p.line((x,0,x,h),fill='#698f7e',width=2);p.line((x+2,0,x+2,h),fill='#b2c4ab',width=1)
    for y in range(0,h,95):p.line((0,y,w,y),fill='#789687',width=1)
    return im
def roofdark(w=160,h=150):
    im=Image.new('RGB',(w,h),'#686767');p=ImageDraw.Draw(im)
    for y in range(0,h,8):
        p.line((0,y,w,y),fill='#494e48')
        for x in range((y//8%2)*6,w,12):p.line((x,y,x,y+8),fill='#50534d')
    return im
def big_east():
    # Full-height gable containing the actual recessed Gothic window and modern doors.
    w,h=330,430; im=brick(w,h,(160,78,54),bw=15,bh=6,mortar=(146,112,87));d=ImageDraw.Draw(im)
    # dark damp footing, entrance opening and dressed-stone surrounds
    d.rectangle((0,394,w,430),fill='#7b7260')
    d.rectangle((82,300,246,430),fill='#4f3a31')
    d.rectangle((89,309,239,429),fill='#563331')
    for x in range(95,239,16):
        d.rectangle((x,314,x+8,425),fill='#242827');d.line((x-2,313,x-2,426),fill='#885243',width=2)
    for y in range(310,420,29):d.line((89,y,239,y),fill='#75574a',width=2)
    # giant central stone-cased Gothic arch above entrance; its ornate tracery is distinctive.
    p=pointed(165,85,190,210,.31);d.polygon(p,fill='#c6b99a'); q=pointed(165,94,174,193,.31);d.polygon(q,fill='#675e49')
    r=pointed(165,102,160,181,.31);d.polygon(r,fill='#35505c')
    # elaborate Gothic intersecting fan tracery: clipped to pointed window.
    gl=Image.new('RGBA',(w,h));g=ImageDraw.Draw(gl)
    for x in range(90,241,12):
        g.line((x,100,x,284),fill='#6e8388',width=1)
    for y in range(104,285,13):g.line((85,y,245,y),fill='#748487',width=1)
    for k in range(4):
        xx=105+k*40
        g.line((xx,153,xx,284),fill='#ccbfa0',width=4)
        # lower spearhead windows, curved tracery branches rise into large arch
        g.arc((xx-20,116,xx+20,172),180,360,fill='#d4c6a7',width=3)
        g.line((xx,135,165+(xx-165)*.24,106),fill='#b9ad91',width=2)
    g.line((165,102,165,284),fill='#d1c4a5',width=5)
    g.line((87,224,243,224),fill='#c6b797',width=3)
    m=mask_poly(im,r);im=Image.composite(gl.convert('RGB'),im,Image.fromarray(np.minimum(np.asarray(gl.getchannel('A')),np.asarray(m))));d=ImageDraw.Draw(im)
    d.rectangle((79,282,251,297),fill='#c5baa1');d.rectangle((76,297,254,305),fill='#6e776c')
    d.rectangle((0,55,60,61),fill='#b6a58b');d.rectangle((270,55,330,61),fill='#b6a58b')
    d.rectangle((0,175,64,182),fill='#b6a58b');d.rectangle((266,175,330,182),fill='#b6a58b')
    for x in [154,171]:d.rectangle((x,31,x+5,62),fill='#69453d')
    # projecting gable buttresses painted deeper at edges, with stone bands
    for x0,x1 in [(0,23),(307,330)]:
        d.rectangle((x0,179,x1,399),fill='#a55339')
        for y in [176,287,396]:d.rectangle((x0,y,x1,y+8),fill='#bfae92')
    return im
def modern(w=280,h=320,right=False):
    im=brick(w,h,(140,78,60),bw=13,bh=5,mortar=(141,111,92));d=ImageDraw.Draw(im)
    d.rectangle((0,0,w,11),fill='#5f625a');d.rectangle((0,40,w,46),fill='#aca38c')
    centers=[w*.28,w*.71] if not right else [w*.19,w*.5,w*.81]
    for c in centers:
        x=int(c);rect_window(d,(x-15,56,x+15,128),2,3)
        if right:rect_window(d,(x-15,187,x+15,259),2,3)
        else:
            d.rectangle((x-17,131,x+17,245),outline='#ae8267',width=2)
    d.rectangle((0,h-14,w,h),fill='#92745d');return im
def nave_side(north=False):
    w,h=510,260; im=brick(w,h,(142,77,57),bw=12,bh=5,mortar=(145,115,90));d=ImageDraw.Draw(im)
    d.rectangle((0,0,w,16),fill='#a35e45');d.rectangle((0,25,w,33),fill='#787d70');d.rectangle((0,33,w,39),fill='#b4a58d')
    for j in range(5):
       cx=55+j*99;arch(d,cx,54,46,175,frame='#7d4b38',glass='#354f52',border=4,cols=4,rows=12,base=.19)
       # pale small sills and slightly alternating blue glass give depth
       d.line((cx-24,232,cx+24,232),fill='#bbb095',width=3)
    for cx in [4,105,203,303,402,505]:
       d.rectangle((cx-6,39,cx+8,246),fill='#9e6246')
       for sy in [41,107,174,242]:d.polygon([(cx-8,sy),(cx+10,sy),(cx+7,sy+10),(cx-6,sy+10)],fill='#b7aa90')
    d.rectangle((0,248,w,h),fill='#928369')
    if north:
       d.rectangle((348,145,384,190),fill='#b7ae95');d.line((353,152,378,152),fill='#625a49',width=2)
    return im
def tower_wall(clock=False,face='west'):
    w,h=220,460;im=brick(w,h,(120,69,55),bw=11,bh=5,mortar=(137,111,90),variation=20);d=ImageDraw.Draw(im)
    # redder structural pilasters on each side; horizontal stone strings
    for box in [(0,0,19,h),(200,0,220,h)]:d.rectangle(box,fill='#a85d43')
    for y in [20,142,210,350,446]:d.rectangle((18,y,202,y+5),fill='#a69a84')
    d.rectangle((0,10,w,20),fill='#64645b')
    # sandstone frame to double gothic louvres
    if not clock:
       p=pointed(110,50,108,82,.25);d.polygon(p,fill='#a19378')
       for x in [85,135]:arch(d,x,63,34,66,frame='#c1b294',glass='#34332d',border=3,cols=1,rows=12,louvre=True,base=.27)
    if clock:
       d.ellipse((78,27,142,91),fill='#7b8b85',outline='#d9ddc2',width=2)
       d.ellipse((81,30,139,88),fill='#c3d3c2',outline='#9ea096',width=1)
       for j in range(12):
          a=2*math.pi*j/12;x=110+24*math.sin(a);y=59-24*math.cos(a)
          d.ellipse((x-1.5,y-1.5,x+1.5,y+1.5),fill='#414e49')
       d.line((110,59,110,42),fill='#3b5149',width=2);d.line((110,59,124,67),fill='#3b5149',width=2)
       # clock above louvres, keep two louvres visible either side below it
       p=pointed(110,96,108,82,.25);d.polygon(p,fill='#a19378')
       for x in [85,135]:arch(d,x,107,34,66,frame='#c1b294',glass='#34332d',border=3,cols=1,rows=12,louvre=True,base=.27)
    else:
       d.ellipse((71,155,149,226),fill='#ab987b');d.ellipse((81,164,139,217),fill='#45575a')
       for y in range(168,216,9):d.line((84,y,136,y),fill='#99a39a',width=1)
       for x in range(88,139,11):d.line((x,168,x,213),fill='#839690',width=1)
    for y in [230,286,337,393]:d.rectangle((203,y,213,y+10),fill='#51463a')
    d.rectangle((0,449,w,460),fill='#a4a293')
    return im
def porch():
    w,h=150,180;im=brick(w,h,(154,76,54),bw=12,bh=5,mortar=(144,113,92));d=ImageDraw.Draw(im)
    path=pointed(75,46,91,135,.35);d.polygon(path,fill='#cead88')
    d.polygon(pointed(75,55,75,125,.35),fill='#363b35')
    for x in range(49,105,11):d.line((x,118,x,180),fill='#75604a',width=1)
    d.rectangle((0,172,w,180),fill='#a39a80')
    return im
def oct_wall():
    im=brick(110,320,(146,81,61),bw=11,bh=5,mortar=(145,115,91));d=ImageDraw.Draw(im)
    d.rectangle((0,0,110,10),fill='#707b66');d.rectangle((0,36,110,43),fill='#c0b195')
    for y,h in [(62,61),(191,56)]:
       d.rectangle((48,y,63,y+h),fill='#b5a58b');d.rectangle((52,y+2,59,y+h-3),fill='#354846')
    d.rectangle((0,305,110,320),fill='#948065');return im

E=texture('road-facing central tracery and door',big_east()); ML=texture('modern south wing',modern(right=False)); MR=texture('modern north wing',modern(right=True))
NS=texture('south nave lancets',nave_side(False)); NN=texture('north nave lancets',nave_side(True))
TW=texture('west brick tower oculus',tower_wall(False)); TC=texture('east and south clock tower',tower_wall(True))
P=texture('arched south porch',porch()); OCT=texture('octagonal turret slits',oct_wall())
B=texture('warm church brick',brick(150,220,(139,77,56),bw=12,bh=5,mortar=(141,110,91)))
BR=texture('old tower red corner brick',brick(110,130,(147,77,55),bw=11,bh=4,mortar=(139,112,92)))
LEAD=texture('green weathered copper',copper(185,230)); SLATE=texture('slate turrets',roofdark())
STONE=solid('aged limestone','#b6ab90'); DARK=solid('dark parapet trim','#626a5d'); IRON=solid('weather vane iron','#4b5148'); DOOR=solid('door plank','#604335')
def face(pts,t,shade=1,uv=None):
    if uv is None: uv=[(0,1),(1,1),(1,0),(0,0)] if len(pts)==4 else [(0,1),(1,1),(.5,0)] if len(pts)==3 else [(0,1)]*len(pts)
    FAC.append((shade,pts,t,uv))
def box(x0,x1,z0,z1,y0,y1,mat,roof=None):
    f,b,l,r=(mat,)*4 if isinstance(mat,int) else mat
    a,c,d,e=[(x0,y0,z1),(x1,y0,z1),(x1,y0,z0),(x0,y0,z0)]
    A,C,D,E0=[(x0,y1,z1),(x1,y1,z1),(x1,y1,z0),(x0,y1,z0)]
    for p,t,s in [([a,c,C,A],f,1),([d,e,E0,D],b,.83),([e,a,A,E0],l,.90),([c,d,D,C],r,.94),([A,C,D,E0],roof if roof is not None else f,.91)]:face(p,t,s)
def gable(x0,x1,z0,z1,y0,y1,wall,roof,endwall=None):
    mid=(x0+x1)/2;a,b,c,d=[(x0,y0,z1),(x1,y0,z1),(x1,y0,z0),(x0,y0,z0)];e,f=[(mid,y1,z1),(mid,y1,z0)]
    face([a,b,e],wall,1);face([c,d,f],endwall or wall,.84);face([a,e,f,d],roof,.87);face([e,b,c,f],roof,1)
def polygon_tower(cx,cz,r,y0,y1,material,roof=None,n=8,rot=math.pi/8):
    p=[(cx+math.cos(rot+i*2*math.pi/n)*r,cz+math.sin(rot+i*2*math.pi/n)*r) for i in range(n)]
    for i,(x,z) in enumerate(p):
        X,Z=p[(i+1)%n];face([(x,y0,z),(X,y0,Z),(X,y1,Z),(x,y1,z)],material,.88+.12*(math.sin(i*2*math.pi/n)+1)/2)
        if roof is not None:face([(x,y1,z),(X,y1,Z),(cx,y1,cz)],roof,.94)
    return p
def polygon_cone(cx,cz,r,y0,y1,mat,n=8,rot=math.pi/8):
    p=[(cx+math.cos(rot+i*2*math.pi/n)*r,cz+math.sin(rot+i*2*math.pi/n)*r)for i in range(n)]
    for i,(x,z) in enumerate(p):
       X,Z=p[(i+1)%n];face([(x,y0,z),(X,y0,Z),(cx,y1,cz)],mat,.86+.14*(math.sin(i*2*math.pi/n)+1)/2)
# Nave: the long, aisleless brick body, an unusually shallow verdigris roof.
box(-8.95,9.01,-13.04,9.05,0,8.35,(B,B,NS,NN),LEAD)
gable(-9.05,9.12,-13.05,9.1,8.34,10.05,B,LEAD)
# continuous stone/gutter strings; side buttresses stay small, not gigantic isolated towers.
for x0,x1 in [(-9.03,-8.82),(8.89,9.1)]:
    box(x0,x1,-13.05,9.1,7.42,7.62,STONE)
    box(x0,x1,-13.05,9.1,8.26,8.39,DARK)
for z in [-11.5,-7.07,-2.7,1.68,6.0]:
    for x in [-9.03,8.86]:
        box(x-.23,x+.23,z-.23,z+.23,0,7.52,B)
        box(x-.30,x+.30,z-.29,z+.29,7.52,7.68,STONE)
        for h in [2.29,4.64]:box(x-.27,x+.27,z-.25,z+.25,h,h+.13,STONE)
# Two actual small projecting south-side gabled entrance porches, slate roofs.
for z in [-10.8,5.4]:
    x0,x1=-9.23,-8.87;z0,z1=z-1.5,z+1.5
    # Side opening faces x negative: a triangular gable aligned north/south, not a flat side backdrop.
    # As photo: porch is virtually against wall; keep projection modest and avoid artificial side wings.
    a=(x0,0,z0);b=(x0,0,z1);c=(x0,4.6,z1);d=(x0,4.6,z0);e=(x0,6.05,z)
    face([a,b,c,d],P,1);face([d,c,e],B)
    face([(x1,4.55,z0),d,e,(x1,6.05,z)],SLATE,.92)
    face([e,c,(x1,4.55,z1),(x1,6.05,z)],SLATE,1)
# Modern, broad flat roofed east conversion; central gable is retained in red brick.
# Existing roadfront photo: left wing two upper sash-like windows only, right wing three upper/lower.
box(-9.2,-3.0,9.0,18.16,0,8.22,(ML,B,ML,B),DARK)
box(5.9,11.89,9.18,18.36,0,8.22,(MR,B,B,MR),DARK)
box(-3.0,5.9,8.9,18.30,0,8.65,(E,B,B,B),LEAD)
# full central elevation texture applied to planar roadfront rectangle + gable triangle; UV continues across both.
# slightly projected plane (few centimetres equivalent) overlays the central wall for precise window alignment.
x0,x1,z0=-3.03,5.93,18.37
h=12.25;y=8.65; t=(h-y)/h
face([(x0,0,z0),(x1,0,z0),(x1,y,z0),(x0,y,z0)],E,1,[(0,1),(1,1),(1,t),(0,t)])
face([(x0,y,z0),(x1,y,z0),((x0+x1)/2,h,z0)],E,1,[(0,t),(1,t),(.5,0)])
face([(x1,y,9.0),(x0,y,9.0),((x0+x1)/2,h,9.0)],B,.84)
face([(x0,y,z0),((x0+x1)/2,h,z0),((x0+x1)/2,h,9.0),(x0,y,9.0)],LEAD,.88)
face([((x0+x1)/2,h,z0),(x1,y,z0),(x1,y,9.0),((x0+x1)/2,h,9.0)],LEAD,1)
# Red-brick projecting gable pillars with weathered stone caps and proportionate base.
for x in [x0+.14,x1-.14]:
    box(x-.13,x+.13,z0-.35,z0+.04,0,7.80,B)
    for yy in [3.2,7.8]:box(x-.21,x+.21,z0-.4,z0+.06,yy,yy+.20,STONE)
# Gable cross: simple architectural finial, no invented spire.
box(1.31,1.47,z0-.05,z0+.07,12.25,12.93,STONE)
box(1.10,1.68,z0-.05,z0+.07,12.63,12.79,STONE)
# Octagonal turret on the SOUTH-east corner, actual narrow slits and copper pyramidal cap.
polygon_tower(-10.48,10.34,1.40,0,8.20,OCT,LEAD)
polygon_tower(-10.48,10.34,1.46,7.95,8.13,STONE)
polygon_cone(-10.48,10.34,1.50,8.20,11.15,LEAD)
# West tower, projection follows OSM: 6.7m square; no church spire.
tx0,tx1,tz0,tz1=-3.66,3.11,-18.30,-11.62
box(tx0,tx1,tz0,tz1,0,14.8,(TC,TW,TW,TW),DARK)
# slender, slightly projecting red corner pilasters and stone string courses around tower.
for x in [tx0+.14,tx1-.14]:
    for z in [tz0+.14,tz1-.14]:
        box(x-.22,x+.22,z-.22,z+.22,0,14.83,BR)
for y in [1.0,4.2,8.0,10.1,14.75]:
    box(tx0+.1,tx1-.1,tz0-.018,tz0+.035,y,y+.105,STONE)
    box(tx0+.1,tx1-.1,tz1-.035,tz1+.018,y,y+.105,STONE)
    box(tx0-.018,tx0+.035,tz0+.1,tz1-.1,y,y+.105,STONE)
    box(tx1-.035,tx1+.018,tz0+.1,tz1-.1,y,y+.105,STONE)
# Actual concave parapet between corner turrets. Top edge curved down in centre.
for (a,b) in [((tx0,tz0),(tx1,tz0)),((tx1,tz0),(tx1,tz1)),((tx1,tz1),(tx0,tz1)),((tx0,tz1),(tx0,tz0))]:
    for i in range(12):
        t=i/12;u=(i+1)/12;v0=(a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t);v1=(a[0]+(b[0]-a[0])*u,a[1]+(b[1]-a[1])*u)
        y0=14.95+.78*(2*t-1)**2;y1=14.95+.78*(2*u-1)**2
        face([(v0[0],14.76,v0[1]),(v1[0],14.76,v1[1]),(v1[0],y1,v1[1]),(v0[0],y0,v0[1])],BR,.93)
        # stone coping; thin band along the curved parapet.
        face([(v0[0],y0-.07,v0[1]),(v1[0],y1-.07,v1[1]),(v1[0],y1+.035,v1[1]),(v0[0],y0+.035,v0[1])],STONE,.85)
# Four octagonal corner turrets, characteristic grey pyramidal rooftop caps.
for x in [tx0+.24,tx1-.24]:
    for z in [tz0+.24,tz1-.24]:
        polygon_tower(x,z,.57,14.75,16.54,BR,SLATE)
        polygon_tower(x,z,.65,16.47,16.59,STONE)
        polygon_cone(x,z,.69,16.59,17.65,SLATE)
# Slim weather-vane at one turret, visible in references. No giant ornamental spire.
box(tx0+.23,tx0+.28,tz0+.23,tz0+.28,17.65,18.8,IRON)
box(tx0-.04,tx0+.55,tz0+.23,tz0+.28,18.65,18.72,IRON)
# Pack each full, unique original texture into a horizontal atlas of height <=512.
# Keep art resolution high enough for the large main-landmark close-up.
rows=[]; width=0; h=max(im.height for _,im in TEX)
atlas=Image.new('RGB',(sum(im.width+2 for _,im in TEX),h),(126,103,86)); at=[]
for _,im in TEX:
    at.append((width,0));atlas.paste(im,(width,0));width+=im.width+2
faces=[]
for shade,pts,idx,uv in FAC:
    im=TEX[idx][1];ox,oy=at[idx];f=[round(shade,4)]
    for p,(u,v) in zip(pts,uv):
        f.extend([round(x/HEIGHT,6) for x in p])
        f.extend([round((ox+.5+u*(im.width-1))/atlas.width,7),round((oy+.5+v*(im.height-1))/atlas.height,7)])
    faces.append(f)
shape={'heading':112,'wide':round(23.80/HEIGHT,6),'high':1,'deep':round(36.72/HEIGHT,6),'size':.82,'footprint':[[round(x/HEIGHT,6),round(z/HEIGHT,6)]for x,z in FOOT],'faces':faces}
# The actual mesh is centered by render engine on its own bounding box; source plan bounds are
# within centimetres of the constructed geometry. Offset no more than a fraction of a metre.
def encode(im,file,cap,target=None):
    if target:
        factor=min(1,target/im.height);im=im.resize((round(im.width*factor),round(im.height*factor)),Image.Resampling.LANCZOS)
    for q in range(86,29,-4):
        b=io.BytesIO();im.save(b,'WEBP',quality=q,method=4)
        if len(b.getvalue())<=cap:file.write_bytes(b.getvalue());return len(b.getvalue())
    return encode(im.resize((round(im.width*.9),round(im.height*.9)),Image.Resampling.LANCZOS),file,cap)
map_atlas=atlas.resize((round(atlas.width*.72),round(atlas.height*.72)),Image.Resampling.LANCZOS)
print('atlas',map_atlas.size,'faces',len(faces),'bytes',encode(map_atlas,D/'shaped/church-woodford.webp',40500))
# Alpha z-buffered projection: one shared scale/baseline in each front/side/back drawing;
# independent painterly original, not a stitched photo. The anti-aliased PNG and normal perspective
# fallback are produced directly from the architectural geometry and authored textures.
def render(angle,pitch,W,H,share=None):
    aa=np.asarray(atlas); ang=math.radians(angle);pit=math.radians(pitch);eye=np.array([math.sin(ang)*math.cos(pit),math.sin(pit),math.cos(ang)*math.cos(pit)]);right=np.array([math.cos(ang),0,-math.sin(ang)]);up=np.cross(eye,right)
    fs=[(f[0],np.array(f[1:]).reshape(-1,5))for f in faces];verts=np.concatenate([f[:,:3]for _,f in fs]);q=np.array([verts@right,verts@up]).T;mn=q.min(0);mx=q.max(0)
    scale=share or min((W*.92)/(mx[0]-mn[0]),(H*.92)/(mx[1]-mn[1]))
    def proj(p):
        t=np.array([p[:,:3]@right,p[:,:3]@up]).T;xy=(t-(mn+mx)/2)*scale;xy[:,1]*=-1;xy[:,0]+=W/2;xy[:,1]+=H*.50;return xy,p[:,:3]@eye
    img=np.zeros((H,W,4),np.uint8);z=np.full((H,W),-1e6)
    for shade,p in fs:
        points,d=proj(p)
        for i in range(1,len(p)-1):
            ix=[0,i,i+1];xy=points[ix,:];dep=d[ix];tex=p[ix,3:];x0=max(0,math.floor(xy[:,0].min()));x1=min(W,math.ceil(xy[:,0].max()+1));y0=max(0,math.floor(xy[:,1].min()));y1=min(H,math.ceil(xy[:,1].max()+1))
            if x1<=x0 or y1<=y0:continue
            mat=np.array([xy[1]-xy[0],xy[2]-xy[0]]).T
            if abs(np.linalg.det(mat))<1e-8:continue
            X,Y=np.meshgrid(np.arange(x0,x1)+.5,np.arange(y0,y1)+.5);w=np.linalg.solve(mat,np.array([X.ravel()-xy[0,0],Y.ravel()-xy[0,1]]));u=w[0].reshape(X.shape);v=w[1].reshape(X.shape);w0=1-u-v
            mask=(u>=0)&(v>=0)&(w0>=0);dep1=w0*dep[0]+u*dep[1]+v*dep[2];mask&=dep1>z[y0:y1,x0:x1]
            U=np.clip((w0*tex[0,0]+u*tex[1,0]+v*tex[2,0])*aa.shape[1],0,aa.shape[1]-1).astype(int);V=np.clip((w0*tex[0,1]+u*tex[1,1]+v*tex[2,1])*aa.shape[0],0,aa.shape[0]-1).astype(int)
            rgb=np.clip(aa[V,U]*shade,0,255).astype(np.uint8)
            img[y0:y1,x0:x1,:3][mask]=rgb[mask];img[y0:y1,x0:x1,3][mask]=255;z[y0:y1,x0:x1][mask]=dep1[mask]
    return Image.fromarray(img)
factor=440/max(shape['wide'],shape['deep'],1)
for name,angle in [('front',0),('side',-90),('back',180)]:
    im=render(angle,0,1024,1024,factor*2);im=im.resize((512,512),Image.Resampling.LANCZOS);b=im.getbbox();a=Image.new('RGBA',(512,512));a.paste(im.crop(b),((512-(b[2]-b[0]))//2,480-(b[3]-b[1])));a.save(A/f'church-woodford-{name}.png')
# Road-facing perspective, south nave visible to the left as it is in source photos.
paint=render(-34,14,1560,1200).resize((1300,1000),Image.Resampling.LANCZOS);paint.save(A/'church-woodford.png');crop=paint.crop(paint.getbbox())
print('portrait',crop.size,encode(crop,D/'church-woodford.webp',125000,512))
print('close',encode(crop,D/'close/church-woodford.webp',280000,1024))
icon=crop.copy();icon.thumbnail((192,192),Image.Resampling.LANCZOS);print('icon',encode(icon,I/'church-woodford.webp',5600))
json.dump({'church-woodford':shape},open(OUT/'shape-delta.json','w'),separators=(',',':'))
preview=Image.new('RGB',(1040,800),'#e8e2d4');im=paint.resize((1040,800),Image.Resampling.LANCZOS);preview.paste(im,(0,0),im);preview.save('rebuilt-church-preview.jpg',quality=94)
# More comparable multi-angle views with true 3D geometry
grid=Image.new('RGB',(1280,870),'#e9e4d8');dr=ImageDraw.Draw(grid)
for i,(ang,label) in enumerate([(0,'East road front'),(-55,'South-east'),(-90,'South side'),(180,'West tower'),(90,'North side'),(55,'North-east')]):
    im=render(ang,10,420,405);gx=i%3*426;gy=i//3*435;grid.paste(im,(gx,gy),im);dr.text((gx+12,gy+406),label,fill='#493b30')
grid.save('rebuilt-church-six-views.jpg',quality=94)
