"""Original Waltham Abbey architectural models. No pixels from reference photographs.
Material patterns are drawn in metres and each roof, wing, chimney, dormer and
memorial tablet is a distinct solid. References and inferred details in
docs/research/waltham-abbey-architecture/README.md. Run with Python/Pillow/numpy.
"""
from PIL import Image,ImageDraw,ImageFont
from pathlib import Path
import math, json, random, numpy as np, io, sys
P=Path(__file__).resolve().parents[1]
OUT=P/'assets/towns/landmarks'
F='/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf'
A='/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'
rgba=lambda c: tuple(c)+(255,) if len(c)==3 else tuple(c)
def dark(c,f=.78):return tuple(int(a*f) for a in c[:3])
def light(c,f=.12):return tuple(int(a+(255-a)*f) for a in c[:3])
def texture(w,h,base,kind='plaster',seed=1):
    # Painterly material texture; slightly irregular dry-brush brick/tile courses.
    r=random.Random(seed); W=max(24,min(560,round(w*27)));H=max(24,min(430,round(h*27)))
    im=Image.new('RGB',(W,H),base);d=ImageDraw.Draw(im)
    if kind in ('brick','stone','tile','board'):
        sx=max(5,round(W/max(1,w)*({'brick':.24,'stone':.56,'tile':.29,'board':1}[kind])))
        sy=max(3,round(H/max(1,h)*({'brick':.085,'stone':.24,'tile':.18,'board':.19}[kind])))
        if kind=='board':sx=W+5
        for j,y in enumerate(range(0,H,sy)):
            for x in range(-sx//2 if j%2 else 0,W,sx):
                n=r.uniform(-.13,.10);c=light(base,n) if n>=0 else dark(base,1+n)
                d.rectangle((x,y,x+sx-1,y+sy-1),fill=c)
            d.line((0,y,W,y),fill=dark(base,.8),width=1)
    # very gentle deterministic paper grain in broad glazed areas
    for _ in range(max(8,W*H//120)):
        x,y=r.randrange(W),r.randrange(H);v=im.getpixel((x,y))
        d.line((x,y,x+r.randint(0,3),y),fill=dark(v,r.uniform(.92,.99)),width=1)
    return im
class Elev:
    def __init__(self,w,h,base,kind='plaster'):
        self.w,self.h=w,h;self.im=texture(w,h,base,kind,round(w*101+h*17));self.d=ImageDraw.Draw(self.im);self.base=base;self.kind=kind
    def p(self,x,y):return (round(x/self.w*(self.im.width-1)),round((1-y/self.h)*(self.im.height-1)))
    def rect(self,x0,y0,x1,y1,c,outline=None,width=1):
        l,b=self.p(x0,y0);r,t=self.p(x1,y1);self.d.rectangle((l,t,r,b),fill=c,outline=outline,width=width)
    def line(self,pts,c,width=.06):
        self.d.line([self.p(*p) for p in pts],fill=c,width=max(1,round(width*self.im.width/self.w)),joint='curve')
    def poly(self,pts,c):self.d.polygon([self.p(*p) for p in pts],fill=c)
    def text(self,x,y,t,color=(236,227,202),h=.26,serif=True):
        f=ImageFont.truetype(F if serif else A,max(8,round(h*self.im.height/self.h)))
        self.d.text(self.p(x,y),t,fill=color,font=f,anchor='mm',stroke_width=0)
    def window(self,x,y,w,h,frame=(233,226,207),pane=(74,87,85),nx=2,ny=3,arch=False):
        self.rect(x-.055,y-.045,x+w+.055,y+h+.045,dark(self.base,.77))
        self.rect(x,y,x+w,y+h,frame)
        m=.07 if w>.7 else .04
        self.rect(x+m,y+m,x+w-m,y+h-m,pane)
        self.rect(x+m,y+m,x+w-m,y+h*.32,light(pane,.07))
        # diagonal soft sky reflection, sash glazing bars
        self.poly([(x+m,y+h*.72),(x+m,y+h-m),(x+w*.77,y+h-m),(x+w*.44,y+h*.67)],light(pane,.18))
        for i in range(1,nx):self.line([(x+w*i/nx,y+m),(x+w*i/nx,y+h-m)],frame,.045)
        for i in range(1,ny):self.line([(x+m,y+h*i/ny),(x+w-m,y+h*i/ny)],frame,.042)
        self.rect(x-.07,y-.06,x+w+.07,y+.045,light(frame,.08))
        if arch:
            self.line([(x-.09,y+h),(x+w*.15,y+h+.21),(x+w*.5,y+h+.30),(x+w*.85,y+h+.21),(x+w+.09,y+h)],frame,.1)
    def door(self,x,y,w,h,c=(55,47,42),frame=(229,220,199),glass=False,ped=False):
        self.rect(x-.10,y,x+w+.10,y+h+.14,frame);self.rect(x,y,x+w,y+h,c)
        if glass:self.window(x+.12,y+h*.45,w-.24,h*.40,frame=frame,nx=2,ny=2)
        self.rect(x+.12,y+.18,x+w-.12,y+h*.38,dark(c,.74))
        self.rect(x+w*.79,y+h*.43,x+w*.86,y+h*.48,(187,137,63))
        if ped:self.poly([(x-.23,y+h+.12),(x+w*.5,y+h+.42),(x+w+.23,y+h+.12)],frame)
    def sign(self,x,y,w,h,text,base=(44,45,38),ink=(238,222,170),serif=True):
        self.rect(x,y,x+w,y+h,dark(base,.67));self.rect(x+.025,y+.025,x+w-.025,y+h-.025,base)
        self.text(x+w/2,y+h*.48,text,ink,min(h*.56,w/max(len(text),1)*1.55),serif)
    def timber(self,ys=(3.1,5.0),step=.75):
        lo,hi=ys;ink=(52,44,39)
        self.line([(0,lo),(self.w,lo)],ink,.16);self.line([(0,hi),(self.w,hi)],ink,.13)
        count=max(2,round(self.w/step))
        for i in range(count+1):
            x=i*self.w/count;self.line([(x,lo),(x,hi)],ink,.11)
            if i<count and i%3==1:self.line([(x,lo),(x+self.w/count,hi)],ink,.11)
    def flowers(self,x,y,w=.65):
        self.rect(x,y,x+w,y+.13,(82,64,40))
        for i in range(5):
            xx=x+w*(i+.5)/5;self.rect(xx-.08,y+.09,xx+.08,y+.29,(69,97,50))
            self.rect(xx-.04,y+.25,xx+.08,y+.33,(161,58,67))

class Mesh:
    def __init__(self,id,heading):self.id=id;self.heading=heading;self.f=[];self.tex=[];self.cache={}
    def texid(self,im):
        if isinstance(im,Elev):im=im.im
        if isinstance(im,tuple):
            key=im
            if key not in self.cache:self.cache[key]=len(self.tex);self.tex.append(Image.new('RGB',(4,4),im))
            return self.cache[key]
        self.tex.append(im);return len(self.tex)-1
    def material(self,c,kind,w=2,h=2):
        key=(c,kind)
        if key not in self.cache:self.cache[key]=self.texid(texture(w,h,c,kind))
        return self.cache[key]
    def face(self,pts,tex,shade=1,uv=None):
        if not isinstance(tex,int):tex=self.texid(tex)
        if uv is None:uv=[(0,0),(1,0),(1,1),(0,1)] if len(pts)==4 else [(0,1),(.5,0),(1,1)]
        self.f.append((shade,pts,tex,uv))
    def wall(self,a,b,y0,y1,tex,shade=1):
        self.face([(a[0],y1,a[1]),(b[0],y1,b[1]),(b[0],y0,b[1]),(a[0],y0,a[1])],tex,shade)
    def roof(self,pts,tex,shade=1):
        self.face(pts,tex,shade)
    def box(self,x0,x1,z0,z1,y0,y1,tex,top=None):
        c=[(x0,z1),(x1,z1),(x1,z0),(x0,z0)]
        for i,(a,b) in enumerate(zip(c,c[1:]+c[:1])):self.wall(a,b,y0,y1,tex,[1,.84,.88,.9][i])
        self.face([(x0,y1,z1),(x1,y1,z1),(x1,y1,z0),(x0,y1,z0)],tex if top is None else top,.95)
    def block(self,x0,x1,z0,z1,eave,ridge,front,side,back,roof=(111,75,60),hip=0,y0=0,omitfront=False,omitsides=False):
        # z+ is the source photographed front. Side/back are inferred only where obscure.
        if not omitfront:self.wall((x0,z1),(x1,z1),y0,eave,front)
        if not omitsides:
            self.wall((x1,z1),(x1,z0),y0,eave,side,.85);self.wall((x0,z0),(x0,z1),y0,eave,side,.92)
        self.wall((x1,z0),(x0,z0),y0,eave,back,.88)
        if ridge<=eave:
            self.roof([(x0,eave,z1),(x1,eave,z1),(x1,eave,z0),(x0,eave,z0)],self.material(roof,'tile'),.89);return
        rt=self.material(roof,'tile');z=(z0+z1)/2;inset=hip*(x1-x0)/2
        a=(x0+inset,ridge,z);b=(x1-inset,ridge,z)
        self.roof([a,b,(x1+.06,eave,z1+.08),(x0-.06,eave,z1+.08)],rt,1)
        self.roof([b,a,(x0-.06,eave,z0-.08),(x1+.06,eave,z0-.08)],rt,.89)
        if hip>0:
            self.roof([(x0-.06,eave,z0-.08),a,(x0-.06,eave,z1+.08)],rt,.91)
            self.roof([(x1+.06,eave,z1+.08),b,(x1+.06,eave,z0-.08)],rt,.87)
        else:
            gable=self.material(side.base,side.kind) if isinstance(side,Elev) else side
            self.face([(x0,eave,z0),a,(x0,eave,z1)],gable,.9)
            self.face([(x1,eave,z1),b,(x1,eave,z0)],gable,.84)
    def chimney(self,x,z,w,d,foot,top,c=(117,78,61)):
        t=self.material(c,'brick');self.box(x-w/2,x+w/2,z-d/2,z+d/2,foot,top,t)
        self.box(x-w*.57,x+w*.57,z-d*.57,z+d*.57,top,top+.11,t)
        for q in [-.22,.22]:self.box(x+w*q-.09,x+w*q+.09,z-.08,z+.08,top+.11,top+.36,(115,76,58))
    def dormer(self,x,z,y,w,h,roofc,frame=(225,218,200),flat=False):
        tex=Elev(w,h,frame);tex.window(.15,.11,w-.3,h-.17,frame=frame,nx=2,ny=2)
        self.wall((x-w/2,z),(x+w/2,z),y,y+h,tex)
        c=self.material(frame,'board');rt=self.material(roofc,'tile');g=h*.35
        self.face([(x-w/2,y+h,z),(x+w/2,y+h,z),(x+w/2,y+h,z-.55),(x-w/2,y+h,z-.55)],rt)
        for a in [x-w/2,x+w/2]:self.face([(a,y,z),(a,y+h,z),(a,y+h,z-.65)],c,.83)
        if not flat:
            self.face([(x-w/2,y+h,z),(x,y+h+g,z),(x+w/2,y+h,z)],frame)
            for a in [x-w/2,x+w/2]:self.face([(x,y+h+g,z),(x,y+h+g,z-.55),(a,y+h,z-.55),(a,y+h,z)],rt,.94)
    def compile(self):
        pts=np.array([p for _,vs,_,_ in self.f for p in vs]);lo=pts.min(0);hi=pts.max(0);centre=(lo+hi)/2;centre[1]=lo[1];unit=hi[1]-lo[1]
        # shelf pack all source faces, scaled to a compact original illustrated atlas
        imgs=[im.resize((max(4,round(im.width*.67)),max(4,round(im.height*.67))),Image.Resampling.LANCZOS) for im in self.tex]
        width=1024;x=y=row=0;loc=[]
        for im in imgs:
            if x+im.width+2>width:x=0;y+=row+2;row=0
            loc.append((x,y));x+=im.width+2;row=max(row,im.height)
        atlas=Image.new('RGB',(width,y+row),(225,222,210))
        f=[]
        for im,(x,y) in zip(imgs,loc):atlas.paste(im,(x,y))
        for tone,vs,t,uv in self.f:
            im=imgs[t];x,y=loc[t];vals=[tone]
            for p,q in zip(vs,uv):vals += [*[(a-b)/unit for a,b in zip(p,centre)],(x+.5+q[0]*(im.width-1))/atlas.width,(y+.5+q[1]*(im.height-1))/atlas.height]
            f.append([round(v,4) for v in vals])
        shape={'heading':self.heading,'wide':round((hi[0]-lo[0])/unit,4),'high':1,'deep':round((hi[2]-lo[2])/unit,4),'faces':f}
        return shape,atlas,unit,hi[0]-lo[0]

def facade(w,h,c,typ='plaster',upper=3,base=None,frame=(231,225,209),n=3,door=True):
    e=Elev(w,h,c,typ)
    for i in range(n):
        cx=w*(i+.5)/n;e.window(cx-.55,h*.56,1.1,min(1.55,h*.35),frame=frame)
    if base:e.rect(0,0,w,.65,base)
    for i in range(n):
        cx=w*(i+.5)/n
        if door and i==n//2:e.door(cx-.47,.02,.94,min(2.2,h*.45),c=(57,59,48),frame=frame,glass=True)
        else:e.window(cx-.68,h*.12,1.36,min(1.55,h*.34),frame=frame,nx=3,ny=2)
    return e

def welsh():
    m=Mesh('pub-welsh-harp',-7);cream=(224,217,195);roof=(119,81,61);black=(56,47,40);F=Elev(17,5,cream)
    F.timber((2.55,4.92),.76)
    for x in [3.4,7.6,12.2]:F.window(x,3.10,1.35,1.35,frame=black,nx=3,ny=3)
    # broad traditional low shopfront with black mullions
    F.rect(0,.15,17,.52,black)
    for x in [3.3,7.5,11.8]:F.window(x,.78,2.6,1.40,frame=black,nx=4,ny=3);F.flowers(x+.5,.54,1.6)
    F.door(14.8,0,1.3,2.15,c=black,frame=cream,glass=True);F.sign(7.0,2.25,9.7,.38,'WELSH HARP',black,(214,184,116))
    side=facade(6.7,5,cream,n=2,door=False);side.timber((2.55,4.92),.8)
    rear=facade(17,5,cream,n=5,door=False);rear.timber((2.55,4.92),.9)
    # Main frontage, west-end open passage, recognisable exposed beams.
    m.block(-7.5,9.5,-3.4,3.3,5,5,F,side,rear,roof)
    passageFront=Elev(5.0,2.35,cream);passageFront.timber((.15,2.25),.63)
    passageBack=Elev(5.0,2.35,cream);passageBack.timber((.15,2.25),.63)
    m.block(-12.5,-7.5,-3.4,3.3,5,5,passageFront,side,passageBack,roof,y0=2.35)
    m.block(-12.5,9.5,-3.4,3.3,5,7.35,cream,cream,cream,roof,hip=.16,y0=5,omitfront=True,omitsides=True)
    # Passage posts left and right, roof is supported with open ground gap.
    for x in [-12.38,-7.67]:
        for z in [-3.05,2.83]:m.box(x-.15,x+.15,z-.18,z+.18,0,2.35,black)
    m.box(-12.5,-7.5,2.82,3.12,2.02,2.35,black)
    # recessed east wing and low projecting ground sash block from the listing
    G=Elev(7,4.9,cream);G.timber((2.6,4.85),.9)
    for x in [1.2,4.7]:G.window(x,3.0,1.1,1.4,black,nx=3,ny=3)
    G.window(.6,.7,2.8,1.4,black,nx=4,ny=3);G.door(5.1,0,1.25,2.2,black,cream,True)
    m.block(9.5,16.5,-4.8,1.4,4.9,7.1,G,facade(6.2,4.9,cream,n=2,door=False),facade(7,4.9,cream,n=2,door=False),roof,hip=.25)
    H=Elev(5.8,2.25,cream);H.window(.6,.5,4.4,1.35,black,nx=6,ny=3)
    m.block(10.1,15.9,1.4,2.95,2.25,2.52,H,cream,cream,roof,hip=.3)
    m.chimney(7,-.2,.65,.6,6.3,7.6);return m

def queens():
    m=Mesh('pub-queens-arms-waltham-abbey',-82);w=10.8;h=5.15;c=(225,220,203);roof=(100,88,77);red=(131,42,51)
    e=Elev(w,h,c);e.rect(0,0,w,.52,red);e.rect(0,h-.12,w,h,(206,203,186))
    for x in [5.6,7.25,8.95]:e.window(x,3.22,1.05,1.45,frame=(238,231,213),nx=2,ny=2)
    e.sign(1.0,3.18,3.45,1.22,'QUEENS ARMS',red,(240,222,159))
    e.door(3.0,0,1.1,2.06,c=red,glass=False);e.door(7.17,0,1.09,2.1,c=red,glass=False)
    for x,ww in [(4.28,2.3),(8.5,1.85)]:e.window(x,.73,ww,1.28,frame=(232,228,209),nx=3,ny=2);e.flowers(x+.3,.58,ww-.6)
    m.block(-w/2,w/2,-5.9,4.0,h,7.93,e,facade(9.9,h,c,n=2,door=False),facade(w,h,c,n=3,door=False),roof,hip=0)
    m.dormer(3.75,2.45,6.08,1.40,1.02,roof,flat=True);m.chimney(4.35,-.1,.75,.8,6.7,8.75)
    # Long hipped rear range documented in listing
    m.block(-4.4,4.6,-14,-5.9,3.7,5.55,facade(9,3.7,c,n=3),facade(8.1,3.7,c,n=3,door=False),facade(9,3.7,c,n=3,door=False),roof,hip=.55)
    return m

def sun():
    m=Mesh('pub-sun-inn-waltham-abbey',175);w=11.6;h=5.0;c=(223,218,198);roof=(105,73,54);base=(51,47,42)
    e=Elev(w,h,c);e.rect(0,0,w,.5,base)
    for x in [1.05,8.6]:e.window(x,2.94,1.7,1.56,frame=(236,228,210),nx=3,ny=4)
    e.text(w/2,3.76,'THE SUN',base,.61);e.text(w/2,3.08,'INN',base,.52)
    for x in [1.6,7.1]:e.door(x,0,1.15,2.0,c=base,glass=False,ped=True)
    for x in [3.3,8.9]:e.window(x,.64,2.2,1.36,nx=3,ny=2)
    m.block(-4.6,7,-5.6,4.2,h,7.45,e,facade(9.8,h,(177,160,135),'board',n=3,door=False),facade(w,h,(182,167,144),'board',n=3,door=False),roof)
    for x in [-1.8,4.6]:m.dormer(x,2.59,5.58,1.5,1.15,roof,frame=(238,231,216))
    m.chimney(-4.1,.1,.7,.65,6.5,8.45)
    left=Elev(3.0,2.8,c);left.window(.5,.65,1.6,1.44,nx=3,ny=3);left.door(2,0,.8,1.85,base,ped=True)
    m.block(-7.6,-4.6,-3.0,4.1,2.8,3.6,left,c,c,roof,hip=.2)
    m.block(-3.0,5.3,-12.2,-5.6,3.1,4.1,facade(8.3,3.1,c,n=3),facade(6.6,3.1,(177,160,135),'board',n=3,door=False),facade(8.3,3.1,c,n=3,door=False),roof,hip=.3)
    return m

def crown():
    m=Mesh('pub-crown-waltham-abbey',-142);w=12.4;h=5.0;c=(224,219,200);roof=(104,72,56);red=(132,58,57)
    e=Elev(w,h,c);e.rect(0,0,w,.26,(126,118,107));e.rect(0,h-.26,w,h,(80,73,60))
    for x in [1.0,4.8,9.7]:e.window(x,3.0,1.4,1.45,nx=3,ny=4)
    e.sign(6.1,2.8,3.0,1.50,'THE CROWN',red)
    for x in [3.4,7.2]:e.door(x,0,1.05,2.04,c=(52,49,43),glass=False)
    for x in [.9,5.2,9.6]:e.window(x,.65,1.65,1.43,nx=3,ny=3);e.flowers(x,.48,1.65)
    m.block(-6.2,6.2,-4.2,4.2,h,7.6,e,facade(8.4,h,c,n=2,door=False),facade(w,h,c,n=3,door=False),roof,hip=.1)
    m.dormer(-4,2.9,5.77,1.3,1.13,roof,flat=True);m.chimney(-2,.2,.8,.8,6.8,8.4)
    return m

def angel():
    m=Mesh('pub-angel-waltham-abbey',0);w=16.2;h=6.18;c=(158,132,96);roof=(91,83,70);green=(42,70,56);brick=(130,80,65)
    e=Elev(w,h,c,'brick');e.rect(0,0,w,.85,green);e.rect(0,2.47,w,2.77,(217,210,183))
    for y in [2.95,5.5,5.95]:e.rect(0,y,w,y+.12,brick)
    for x in [1.1,4.8,9.25,13.9]:e.window(x,3.63,1.19,1.72,nx=2,ny=3)
    for x,ww in [(1.0,3.95),(7.2,2.8),(12.1,3.1)]:e.window(x,.91,ww,1.45,nx=4,ny=2)
    for x in [5.45,10.5]:e.door(x,0,1.15,2.40,c=green,glass=True)
    e.sign(.85,2.23,4.2,.49,'THE ANGEL',green);e.sign(11.75,2.24,3.9,.49,'McMULLEN',green)
    m.block(-8.1,8.1,-4.5,4.5,h,7.92,e,facade(9,h,c,'brick',n=2,door=False),facade(w,h,c,'brick',n=4,door=False),roof,hip=.18)
    m.chimney(6.5,0,.74,.75,7.15,8.8);m.chimney(-6.7,-.1,.65,.65,7.12,8.56)
    return m

def sultan():
    m=Mesh('pub-sultan-waltham-abbey',-3);c=(116,91,75);roof=(81,74,67);green=(51,74,58);cream=(218,214,196)
    # Photograph looks from the south-east corner: a narrow brown brick
    # hipped southern range with a green sign and large glazing, a taller
    # rear range, white rendered upper storey on the east, and hipped porch.
    e=Elev(8.6,5.35,c,'brick');e.window(3.12,3.18,2.04,1.56,nx=3,ny=2)
    e.sign(1.18,2.20,6.24,.56,'THE SULTAN',green)
    e.window(1.40,.67,5.84,1.50,nx=6,ny=2)
    side=facade(8.1,5.35,c,'brick',n=2,door=False)
    m.block(-4.9,3.7,-.5,7.6,5.35,7.85,e,side,facade(8.6,5.35,c,'brick',n=2,door=False),roof,hip=.62)
    F=Elev(4.1,2.9,c,'brick');F.window(.35,.75,.95,1.1,nx=2,ny=2);F.door(1.7,0,1.05,2.2,glass=True)
    m.block(-9,-4.9,1.7,7.6,2.9,4.1,F,c,c,roof,hip=.45)
    B=Elev(12.2,5.8,c,'brick');B.rect(0,2.65,12.2,5.8,cream)
    for x in [1,4,8.5]:B.window(x,3.35,1.65,1.6,nx=2,ny=2)
    B.window(1.0,.78,4.2,1.48,nx=4,ny=2);B.door(6.2,0,1.1,2.2,glass=True);B.window(8.0,.7,3.5,1.5,nx=4,ny=2)
    m.block(-6.0,6.2,-12.8,-.5,5.8,8.5,facade(12.2,5.8,c,'brick',n=3),B,facade(12.2,5.8,c,'brick',n=3,door=False),roof,hip=.62)
    # Cream eastern wall ground floor and a dark hipped projecting porch.
    q=Elev(3.1,2.55,c,'brick');q.window(.3,.7,2.5,1.38,nx=4,ny=3)
    m.block(6.2,8.3,-8.7,-4.1,2.55,3.8,q,c,c,roof,hip=.6)
    for x,z in [(-2.4,4.5),(1.3,-3.8),(-1.3,-8.6)]:m.chimney(x,z,.75,.8,7.2,9.25,c)
    return m

def townhall():
    m=Mesh('historic-waltham-abbey-town-hall',162);c=(151,78,65);roof=(108,72,61);stone=(204,183,150)
    # 1904 Queen Anne revival civic hall, red brick / terracotta. The broad
    # arched assembly-hall window at left and central clock gable are integral.
    w=24.0;h=7.3;e=Elev(w,h,c,'brick')
    for yy in [.65,2.82,4.9,6.84]:e.rect(0,yy,w,yy+.10,(112,57,46))
    for x in [1.15,3.24,5.3,10.1,17.1,20.5]:e.window(x,1.12,1.15,1.66,frame=stone,nx=2,ny=3,arch=True)
    e.window(1.35,3.48,4.6,3.18,frame=stone,nx=4,ny=5,arch=True)
    e.window(8.0,3.82,2.2,2.05,frame=stone,nx=3,ny=4)
    for x in [16.4,20]:e.window(x,3.8,2.2,2.10,frame=stone,nx=3,ny=4,arch=True)
    e.door(12.48,0,2.2,2.80,c=(57,43,35),frame=stone);e.line([(12.1,2.55),(12.35,3.03),(13.55,3.45),(14.75,3.03),(15.05,2.55)],stone,.17)
    e.window(12.4,4.0,2.5,2.00,frame=stone,nx=3,ny=4)
    e.sign(11.55,3.03,4.2,.47,'TOWN HALL',(76,50,42),stone)
    m.block(-12,12,-5.6,5.0,h,10.22,e,facade(10.6,h,c,'brick',n=3,door=False),facade(w,h,c,'brick',n=6,door=False),roof,hip=.18)
    # Projecting left assembly bay and front-facing gable, not drawn flat.
    L=Elev(6.4,h,c,'brick')
    # High semicircular fanlight, white radial tracery; actual left hall photo.
    xx=3.2;yy=5.13;r=1.72
    L.rect(xx-r,3.24,xx+r,yy,stone);L.rect(xx-r+.09,3.32,xx+r-.09,yy,(63,83,83))
    arc=[(xx+r*math.cos(math.pi*j/32),yy+r*math.sin(math.pi*j/32)) for j in range(33)]
    L.poly(arc+[(xx-r,yy)],stone)
    r2=r-.12;arc2=[(xx+r2*math.cos(math.pi*j/32),yy+r2*math.sin(math.pi*j/32)) for j in range(33)]
    L.poly(arc2+[(xx-r2,yy)],(63,83,83))
    for j in range(1,6):
        a=math.pi*j/6;L.line([(xx,yy),(xx+r2*math.cos(a),yy+r2*math.sin(a))],stone,.08)
    mid=[(xx+.88*math.cos(math.pi*j/24),yy+.88*math.sin(math.pi*j/24)) for j in range(25)];L.line(mid,stone,.075)
    for j in range(1,5):L.line([(xx-r+j*2*r/5,3.32),(xx-r+j*2*r/5,yy)],stone,.08)
    L.line([(xx-r,yy),(xx+r,yy)],stone,.1);L.line([(xx-r,4.14),(xx+r,4.14)],stone,.08)
    L.line([(xx-r-.13,yy),*[(xx+(r+.13)*math.cos(math.pi*j/24),yy+(r+.13)*math.sin(math.pi*j/24)) for j in range(24,-1,-1)]],(194,158,128),.10)
    for x in [.75,2.58,4.4]:L.window(x,1.06,1.18,1.64,stone,nx=2,ny=3,arch=True)
    m.wall((-11.7,5.5),(-5.3,5.5),0,h,L);m.wall((-11.7,5),(-11.7,5.5),0,h,c);m.wall((-5.3,5.5),(-5.3,5),0,h,c)
    m.face([(-11.7,h,5.51),(-8.5,9.1,5.51),(-5.3,h,5.51)],m.material(c,'brick'))
    for x in [-11.7,-5.3]:m.face([(-8.5,9.1,5.51),(-8.5,9.7,1.1),(x,h,3.7),(x,h,5.51)],m.material(roof,'tile'),.9)
    # Central clock turret has real raised roof, clock and base balcony.
    x=1.4;T=Elev(4.1,3.2,c,'brick');T.window(.65,.4,2.8,1.68,stone,nx=3,ny=3)
    m.box(x-2.05,x+2.05,3.25,5.48,6.8,10.0,c)
    m.wall((x-2.05,5.50),(x+2.05,5.50),6.8,10.0,T)
    clock=Elev(3.5,2.6,roof,'tile');clock.poly([(.8,.15),(1.75,2.18),(2.7,.15)],stone)
    cx,cy=clock.p(1.75,1.0);rr=round(clock.im.width*.145);clock.d.ellipse((cx-rr-3,cy-rr-3,cx+rr+3,cy+rr+3),fill=(219,218,207),outline=(185,177,160),width=2)
    clock.d.ellipse((cx-rr,cy-rr,cx+rr,cy+rr),fill=(53,56,55),outline=(73,71,66),width=2)
    rt=m.material(roof,'tile')
    m.face([(x-2.55,10.0,5.65),(x-1.02,13.55,4.35),(x+1.02,13.55,4.35),(x+2.55,10.0,5.65)],rt,1)
    # Stone oculus in the sloping roof: use its true plane rather than a
    # distorted texture mapped across a trapezoid. The black opening has no
    # clock hands in the contemporary photograph.
    roofz=lambda y:5.65-(y-10.0)*1.3/3.55+.016
    m.face([(x-.88,10.34,roofz(10.34)),(x,11.96,roofz(11.96)),(x+.88,10.34,roofz(10.34))],stone)
    def circ(r):
        return [(x+r*math.cos(2*math.pi*i/32),11.14+r*math.sin(2*math.pi*i/32),roofz(11.14+r*math.sin(2*math.pi*i/32))+.014) for i in range(32)]
    for ring,color,zoff in [(.54,(231,226,211),0),(.39,(52,56,55),.02)]:
        p=circ(ring);c0=(x,11.14,roofz(11.14)+.014+zoff)
        for a,b in zip(p,p[1:]+p[:1]):
            m.face([c0,(a[0],a[1],a[2]+zoff),(b[0],b[1],b[2]+zoff)],color)
    m.face([(x+2.55,10,5.65),(x+1.02,13.55,4.35),(x+1.02,13.55,3.35),(x+2.55,10,2.85)],rt,.85)
    m.face([(x+2.55,10,2.85),(x+1.02,13.55,3.35),(x-1.02,13.55,3.35),(x-2.55,10,2.85)],rt,.88)
    m.face([(x-2.55,10,2.85),(x-1.02,13.55,3.35),(x-1.02,13.55,4.35),(x-2.55,10,5.65)],rt,.91)
    m.box(x-1.03,x+1.03,3.35,4.35,13.55,13.64,(95,75,59))
    m.box(x-2.24,x+2.24,5.0,5.8,3.25,3.48,stone)
    for x2 in np.linspace(x-2,x+2,10):m.box(x2-.035,x2+.035,5.73,5.79,3.48,4,(67,61,53))
    m.box(x-2.12,x+2.12,5.72,5.80,3.94,4.02,(67,61,53))
    m.dormer(-3.4,3.45,7.8,1.9,1.55,roof,frame=(235,228,212));m.dormer(7.2,3.45,7.8,3.1,1.6,roof,frame=(235,228,212))
    m.chimney(-6.4,0,.74,.7,9.4,10.9,c);m.chimney(8.3,-.2,.72,.65,9.4,10.8,c)
    return m

def memorial():
    m=Mesh('historic-waltham-abbey-war-memorial',15);c=(155,143,111);strc=(182,173,147);darkc=(91,90,80)
    # Recovered hospital plaques in stepped low sandstone/brick screen. The
    # rather modest cross grows from the *wall*, not a tall obelisk.
    m.box(-2.4,2.4,-.48,.48,0,.34,m.material(c,'stone'))
    m.box(-2.5,2.5,-.48,.49,.34,.48,strc)
    m.box(-2.18,2.18,-.27,.30,.48,1.12,m.material(c,'stone'))
    e=Elev(4.36,.64,c,'stone')
    # two small heraldic side plaques, abstracted emblems without adding names.
    for x in [.52,3.45]:
        e.rect(x,.12,x+.33,.57,(232,225,207));e.poly([(x+.055,.22),(x+.12,.47),(x+.215,.47),(x+.275,.22),(x+.165,.17)],(87,68,42));e.rect(x+.103,.37,x+.23,.45,(211,165,75))
    m.wall((-2.18,.305),(2.18,.305),.48,1.12,e)
    # Stepped/gabled stone centre and shoulders, true side depth.
    poly=[(-2.18,1.12),(-1.25,1.56),(-.79,1.70),(.79,1.70),(1.25,1.56),(2.18,1.12)]
    for i,(a,b) in enumerate(zip(poly,poly[1:])):
        m.face([(a[0],a[1],.30),(b[0],b[1],.30),(b[0],1.12,.30),(a[0],1.12,.30)],m.material(c,'stone'))
        m.face([(a[0],a[1],-.27),(b[0],b[1],-.27),(b[0],1.12,-.27),(a[0],1.12,-.27)],m.material(c,'stone'),.88)
        m.face([(a[0],a[1],.30),(b[0],b[1],.30),(b[0],b[1],-.27),(a[0],a[1],-.27)],strc,.95)
    plaque=Elev(1.24,1.17,(229,227,214));plaque.text(.62,1.01,'IN MEMORY',darkc,.12)
    # Fine ruled inscriptions stand for weathered names. No invented names.
    for i in range(10):
        y=.89-i*.073
        plaque.line([(.13,y),(.55,y)],(135,132,121),.013);plaque.line([(.68,y),(1.11,y)],(135,132,121),.013)
    m.box(-.65,.65,.30,.344,.48,1.65,strc)
    m.wall((-.62,.35),(.62,.35),.48,1.65,plaque)
    m.box(-.095,.095,-.10,.10,1.70,2.30,darkc);m.box(-.28,.28,-.10,.10,2.05,2.20,darkc)
    return m

MODELS={'pub-welsh-harp':welsh,'pub-queens-arms-waltham-abbey':queens,'pub-sun-inn-waltham-abbey':sun,'pub-crown-waltham-abbey':crown,'pub-angel-waltham-abbey':angel,'pub-sultan-waltham-abbey':sultan,'historic-waltham-abbey-town-hall':townhall,'historic-waltham-abbey-war-memorial':memorial}

def render(shape,atlas,angle,pitch,canvas=512,scale=None):
    a=np.asarray(atlas.convert('RGBA'));ang,pit=math.radians(angle),math.radians(pitch)
    eye=np.array([math.sin(ang)*math.cos(pit),math.sin(pit),math.cos(ang)*math.cos(pit)])
    right=np.array([math.cos(ang),0,-math.sin(ang)]);up=np.cross(eye,right)
    faces=[(f[0],np.array(f[1:]).reshape(-1,5)) for f in shape['faces']]
    verts=np.concatenate([f[:,0:3] for _,f in faces]);view=np.array([verts @ right,verts @ up]).T
    mn=view.min(0);mx=view.max(0);scale=scale or (canvas*.88)/max(mx-mn)
    # all orthographic elevations share physical scale and baseline
    origin=np.array([canvas/2,canvas*.9375])
    def proj(p):
        t=np.array([p[:,0:3]@right,p[:,0:3]@up]).T
        xy=(t-np.array([(mn[0]+mx[0])/2,mn[1]]))*scale;xy[:,1]*=-1;return xy+origin,p[:,0:3]@eye
    img=np.zeros((canvas,canvas,4),np.uint8);z=np.full((canvas,canvas),-1e6)
    for shade,p in faces:
        points,dep=proj(p)
        for j in range(1,len(p)-1):
            ind=[0,j,j+1];xy=points[ind,:];depth=dep[ind];tex=p[ind,3:]
            x0=max(0,math.floor(xy[:,0].min()));x1=min(canvas,math.ceil(xy[:,0].max()+1));y0=max(0,math.floor(xy[:,1].min()));y1=min(canvas,math.ceil(xy[:,1].max()+1))
            if x1<=x0 or y1<=y0:continue
            mat=np.array([xy[1]-xy[0],xy[2]-xy[0]]).T
            if abs(np.linalg.det(mat))<1e-8:continue
            X,Y=np.meshgrid(np.arange(x0,x1)+.5,np.arange(y0,y1)+.5)
            w=np.linalg.solve(mat,np.array([X.ravel()-xy[0,0],Y.ravel()-xy[0,1]]));u=w[0].reshape(X.shape);v=w[1].reshape(X.shape);w0=1-u-v
            D=w0*depth[0]+u*depth[1]+v*depth[2];mask=(u>=-1e-7)&(v>=-1e-7)&(w0>=-1e-7)&(D>z[y0:y1,x0:x1])
            U=np.clip((w0*tex[0,0]+u*tex[1,0]+v*tex[2,0])*a.shape[1],0,a.shape[1]-1).astype(int);V=np.clip((w0*tex[0,1]+u*tex[1,1]+v*tex[2,1])*a.shape[0],0,a.shape[0]-1).astype(int)
            rgba=a[V,U];rgba[:,:,:3]=np.clip(rgba[:,:,:3]*shade,0,255).astype(np.uint8)
            img[y0:y1,x0:x1][mask]=rgba[mask];z[y0:y1,x0:x1][mask]=D[mask]
    return Image.fromarray(img)

def write_webp(im,path,cap):
    path.parent.mkdir(parents=True,exist_ok=True)
    for q in range(78,9,-6):
        b=io.BytesIO();im.save(b,'WEBP',quality=q,method=4,exact=True)
        if len(b.getvalue())<=cap:path.write_bytes(b.getvalue());return len(b.getvalue())
    im=im.resize((max(10,int(im.width*.82)),max(10,int(im.height*.82))),Image.Resampling.LANCZOS)
    return write_webp(im,path,cap)

def main():
    ids=sys.argv[1:] or list(MODELS);shapes={}
    OUT.mkdir(parents=True,exist_ok=True)
    for id in ids:
        model=MODELS[id]();shape,atlas,unit,width=model.compile();shapes[id]=shape
        atlas=atlas.crop(atlas.getbbox())
        # Width/height of each original projection is consistent, with a shared
        # y=480 baseline. A separately rendered three-quarter picture is used for pins.
        scale=448/max(shape['wide'],shape['deep'],shape['high'])
        for name,angle in [('front',0),('side',-90),('back',180)]:
            im=render(shape,atlas,angle,0,512,scale);im.save(OUT/f'{id}-{name}.png',optimize=True)
        art=render(shape,atlas,26,17,1024)
        art.save(OUT/f'{id}.png',optimize=True)
        cut=art.crop(art.getbbox())
        # Small original paints; no photo source embedded. Keep total budgets
        # modest (the root integration can optimise other existing sheets).
        n=write_webp(atlas,P/'data/places-map/shaped'/f'{id}.webp',42000)
        for path,lim,cap in [('data/places-map/local',160,6500),('data/places-map/close/local',384,23000),('data/icons/places',192,6300)]:
            ratio=min(1,lim/(max(cut.size) if path.endswith('places') else cut.height))
            im=cut.resize((max(1,round(cut.width*ratio)),max(1,round(cut.height*ratio))),Image.Resampling.LANCZOS)
            write_webp(im,P/path/f'{id}.webp',cap)
        print(id,'width m',round(width,2),'height m',round(unit,2),'faces',len(shape['faces']),'atlas bytes',n,'aspect',round(cut.width/cut.height,3),flush=True)
    file=P/'places-map/data/shapes.json';old=file.read_text().rstrip();existing=json.loads(old)
    if any(id in existing for id in ids):
        # reruns replace only the selected shape rows, preserving source style
        old='\n'.join(line for line in old.splitlines() if not any(line.strip().startswith(json.dumps(id)+':') for id in ids)).rstrip()
        old=old[:-1].rstrip().rstrip(',')+'\n}'
    file.write_text(old[:-1].rstrip().rstrip(',')+',\n'+',\n'.join(' '+json.dumps(id)+': '+json.dumps(shape,separators=(',',':')) for id,shape in shapes.items())+'\n}\n')
    json.loads(file.read_text())
if __name__=='__main__':main()
