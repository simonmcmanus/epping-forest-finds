"""Standalone Leyton Town Hall atlas/mesh. Original procedural architectural illustrations,
based on Historic England NHLE 1065587 and the actual north/east elevations in 2017/18 Geograph photos.
Coordinates use +z frontage and +x right/north return.
"""
from PIL import Image, ImageDraw, ImageFilter
import json, math, random, numpy as np
from pathlib import Path
D=Path(__file__).parent
rng=random.Random(71)
def rgb(h): return tuple(bytes.fromhex(h))
cream=rgb('e9dcc3'); creamdark=rgb('ae9e83'); light=rgb('f3e7d0'); red=rgb('a65345'); mortar=rgb('aa8075')
stone=rgb('d0c5b0'); coal=rgb('45515a'); glass=rgb('8194a1'); slate=rgb('555969')
def rect(draw, b, fill, out=None, width=1): draw.rectangle(tuple(round(v) for v in b),fill=fill,outline=out,width=max(1,round(width)))
def textured(m):
 a=np.asarray(m,dtype=np.int16); rnd=np.random.default_rng(43).normal(0,2.2,a.shape[:2])[...,None]; return Image.fromarray(np.uint8(np.clip(a+rnd,0,255)))
def bricks(w,h,tone=red):
 im=Image.new('RGB',(w,h),tone); p=ImageDraw.Draw(im)
 for j,y in enumerate(range(0,h,7)):
  for x in range(-10+(j%2)*10,w,20):
   c=tuple(max(0,min(255,v+rng.randint(-10,10))) for v in tone)
   rect(p,(x,y,x+18,y+6),c)
  p.line((0,y,w,y),fill=mortar,width=1)
 return im
def ledge(p,x0,y,x1,h=4):
 rect(p,(x0,y,x1,y+h),creamdark); rect(p,(x0,y,x1,y+h*0.63),cream);p.line((x0,y+1,x1,y+1),fill=light,width=1)
def pilaster(p,x,y0,y1,w):
 rect(p,(x-w/2,y0,x+w/2,y1),creamdark)
 rect(p,(x-w/2+1,y0,x+w/2-1,y1-2),cream)
 rect(p,(x-w/2+2,y0+5,x+w/2-3,y1-5),light)
 for yy in [y0,y0+5,y1-5,y1]: ledge(p,x-w/2-2,yy,x+w/2+2,2)
def arch(p,x0,y0,x1,y1,glazed=True):
 w=x1-x0; r=w/2; cy=y0+r; thickness=max(3,w*.11)
 # stone surround and brick ring; round arch exact, never pointed
 for pad,c in [(0,creamdark),(1,light),(thickness,red),(thickness+3,creamdark),(thickness+4,cream)]:
  a,b=x0+pad,x1-pad; top=y0+pad
  if b<=a: continue
  p.pieslice((a,top,b,top+(b-a)),180,360,fill=c)
  rect(p,(a,top+(b-a)/2,b,y1),c)
 q=thickness+7; a,b=x0+q,x1-q; top=y0+q
 if b>a:
  c=glass if glazed else rgb('c8c0b2')
  p.pieslice((a,top,b,top+(b-a)),180,360,fill=c)
  rect(p,(a,top+(b-a)/2,b,y1-4),c)
  if glazed:
   p.line((a+1,cy,a+1,y1-4),fill=coal,width=2);p.line((b-1,cy,b-1,y1-4),fill=coal,width=2)
   p.line(((a+b)/2,top+1,(a+b)/2,y1-4),fill=light,width=2)
   for yy in [cy+2,(cy+y1)/2,y1-4]: p.line((a,yy,b,yy),fill=light,width=2)
  else:
   # central recessed plain white stone niche, shaped moulding
   rect(p,(a+2,cy+2,b-2,y1-7),rgb('ded5c4'))
   p.line((a+1,cy+1,a+1,y1-6),fill=creamdark,width=1)
 ledge(p,x0-2,y1-2,x1+2,4)
def sash(p,x0,y0,x1,y1):
 rect(p,(x0-2,y0-2,x1+2,y1+1),creamdark);rect(p,(x0-1,y0-1,x1+1,y1),cream)
 rect(p,(x0+2,y0+2,x1-2,y1-1),coal);rect(p,(x0+3,y0+3,x1-3,y1-3),glass)
 p.line(((x0+x1)/2,y0+2,(x0+x1)/2,y1-2),fill=cream,width=1);p.line((x0+2,(y0+y1)/2,x1-2,(y0+y1)/2),fill=cream,width=1)
 ledge(p,x0-3,y1,x1+3,3)
def mainface(w,h,bays,glazed):
 im=bricks(w,h);p=ImageDraw.Draw(im)
 floor=h*.65
 # striped rustication on ground storey
 for y in np.arange(floor+5,h,13): rect(p,(0,y,w,y+4),cream)
 ledge(p,0,h-5,w,5);ledge(p,0,floor-5,w,7);ledge(p,0,floor-14,w,4)
 # parapet above frieze, shallow red rectangles framed by stone
 rect(p,(0,0,w,20),creamdark);rect(p,(0,1,w,18),cream)
 for x in range(6,w-4,15):rect(p,(x,3,x+10,15),red)
 ledge(p,0,18,w,4);ledge(p,0,22,w,5)
 # Classical frieze with incised ornaments
 rect(p,(0,28,w,46),cream);ledge(p,0,44,w,3)
 spacing=(w-18)/bays
 for i in range(bays):
  x=9+spacing*(i+.5);a=x-spacing*.35;b=x+spacing*.35
  arch(p,a,49,b,floor-18,glazed=glazed)
  for sx in [x-spacing*.44,x+spacing*.44]:pilaster(p,sx,65,floor-16,7)
  sash(p,x-spacing*.19,floor+10,x+spacing*.19,h-15)
  p.ellipse((x-5,31,x+5,41),outline=creamdark,width=1);p.ellipse((x-3,33,x+3,39),outline=creamdark,width=1)
 # octagonal corner pilasters stylised on texture
 for x in [3,w-4]:
  rect(p,(x-5,0,x+5,h),red)
  for y in [14,29,46,floor-14,floor-6,floor+5,floor+18,floor+31,floor+44,h-5]:ledge(p,x-5,y,x+5,3)
 return textured(im)
def wingface(w,h,bays=9,annex=False,blank=False):
 im=bricks(w,h,red);p=ImageDraw.Draw(im)
 floor=h*.67 if not annex else h*.54
 for y in np.arange(floor+2,h,11):rect(p,(0,y,w,y+3),cream)
 for y in [0,7,15,floor-4,floor+2,h-5]:ledge(p,0,y,w,3)
 spacing=(w-12)/bays
 for i in range(bays):
  x=6+spacing*(i+.5)
  if annex or blank:
   rect(p,(x-spacing*.29,20,x+spacing*.29,floor-12),rgb('a76150'),creamdark)
  else:
   arch(p,x-spacing*.36,20,x+spacing*.36,h*.42,True)
   sash(p,x-spacing*.24,h*.45,x+spacing*.24,floor-10)
  sash(p,x-spacing*.21,floor+9,x+spacing*.21,h-12)
 return textured(im)
def simpleface(w,h,bays=4):
 im=bricks(w,h, rgb('a76857'));p=ImageDraw.Draw(im)
 for y in [0,6,h*.49,h*.52,h-5]:ledge(p,0,y,w,4)
 for i in range(bays):
  x=(i+.5)*w/bays;ww=min(w/bays*.22,22)
  sash(p,x-ww,h*.16,x+ww,h*.42);sash(p,x-ww,h*.61,x+ww,h*.86)
 return textured(im)
def roof(w,h):
 im=Image.new('RGB',(w,h),slate);p=ImageDraw.Draw(im)
 for j,y in enumerate(range(0,h,6)):
  for x in range(-8+(j%2)*8,w,16):
   v=rng.randint(-12,10);c=tuple(max(0,min(255,a+v)) for a in slate)
   rect(p,(x,y,x+15,y+5),c);p.line((x,y+5,x+15,y+5),fill=rgb('414650'))
 return textured(im)
def stonepanel(w,h,c=cream):
 im=Image.new('RGB',(w,h),c);p=ImageDraw.Draw(im)
 for y in range(0,h,14):p.line((0,y,w,y),fill=creamdark,width=1)
 return textured(im)
def brickpanel(w,h):return textured(bricks(w,h))
def porch(w,h):
 im=stonepanel(w,h);p=ImageDraw.Draw(im)
 arch(p,w*.25,h*.18,w*.75,h*.98,True)
 # dark doorway over panes
 p.rounded_rectangle((w*.34,h*.35,w*.66,h),radius=w*.12,fill=rgb('34413f'))
 p.line((w*.5,h*.45,w*.5,h),fill=rgb('6c7d75'),width=2)
 for x in [w*.14,w*.86]:pilaster(p,x,h*.12,h*.96,w*.10)
 ledge(p,0,h*.08,w,5); return textured(im)
def pediment(w,h):
 im=Image.new('RGBA',(w,h),(0,0,0,0));p=ImageDraw.Draw(im)
 p.polygon([(1,h-1),(w/2,2),(w-2,h-1)],fill=creamdark)
 p.polygon([(5,h-4),(w/2,8),(w-6,h-4)],fill=light)
 p.polygon([(12,h-7),(w/2,14),(w-13,h-7)],fill=cream)
 p.ellipse((w*.43,h*.55,w*.57,h*.82),outline=creamdark,width=2);return im
def ornategable(w,h):
 im=Image.new('RGBA',(w,h),(0,0,0,0));p=ImageDraw.Draw(im)
 p.polygon([(0,h),(0,h*.38),(w*.12,h*.38),(w*.12,h*.18),(w*.29,h*.18),(w*.32,0),(w*.68,0),(w*.71,h*.18),(w*.88,h*.18),(w*.88,h*.38),(w,h*.38),(w,h)],fill=red)
 for x in [w*.09,w*.91]:rect(p,(x-4,h*.36,x+4,h),cream)
 rect(p,(w*.17,h*.39,w*.83,h-3),cream)
 for x in [w*.27,w*.5,w*.73]:
  p.arc((x-9,h*.42,x+9,h*.71),180,360,fill=creamdark,width=2);rect(p,(x-9,h*.56,x+9,h*.89),cream,creamdark)
 ledge(p,w*.07,h*.35,w*.93,3)
 ledge(p,w*.22,h*.18,w*.78,3)
 return im
def lantern(w,h):
 im=Image.new('RGB',(w,h),cream);p=ImageDraw.Draw(im)
 for i in range(4):sash(p,i*w/4+4,8,(i+1)*w/4-4,h-9)
 ledge(p,0,0,w,5);ledge(p,0,h-5,w,5);return textured(im)
panels={
 'east':mainface(270,202,3,False),
 'north':mainface(400,202,6,True),
 'wing':wingface(350,166,9),
 'annex':wingface(285,143,6,True),
 'quiet':simpleface(250,165,5),
 'quiet2':simpleface(140,180,3),
 'roof':roof(220,90),
 'stone':stonepanel(72,100),
 'brick':brickpanel(70,100),
 'porch':porch(92,108),
 'pediment':pediment(96,47),
 'gable':ornategable(124,64),
 'lantern':lantern(96,64),
}
# Two rows packed with 3px gutters. Keep 512px height.
atlas=Image.new('RGBA',(1400,426),(0,0,0,0))
pos={}
for keys,y in [(['east','north','wing','annex'],4),(['quiet','quiet2','roof','stone','brick','porch','pediment','gable','lantern'],212)]:
 x=4
 for name in keys:
  im=panels[name].convert('RGBA'); atlas.paste(im,(x,y),im);pos[name]=(x,y,im.width,im.height);x+=im.width+5
assert max(x+w for x,y,w,h in pos.values())<atlas.width
# Trim unused bottom, atlas uses only panel rectangles. Preserve alpha.
atlas=atlas.crop((0,0,atlas.width,max(y+h for x,y,w,h in pos.values())+4))
for q in [88,84,80,76,72,68,64,60]:
 atlas.save(D/'leyton-town-hall.webp',quality=q,method=6)
 if (D/'leyton-town-hall.webp').stat().st_size<=125000:break
atlas.save(D/'leyton-town-hall-atlas-preview.png')
A,B=atlas.size
faces=[]
def f(v,mat,shade=1,uv=None):
 x,y,w,h=pos[mat]
 if uv is None: uv=[(0,0),(1,0),(1,1),(0,1)] if len(v)==4 else [(0,0),(1,0),(.5,1)]
 a=[shade]
 for (X,Y,Z),(u,t) in zip(v,uv):
  a += [round(X,4),round(Y,4),round(Z,4),round((x+.5+u*(w-1))/A,6),round(1-(y+.5+(1-t)*(h-1))/B,6)]
 faces.append(a)
def block(x0,x1,z0,z1,y0,y1,fr,ri,ba,le,roofmat='roof',top=True):
 f([(x0,y0,z1),(x1,y0,z1),(x1,y1,z1),(x0,y1,z1)],fr,1)
 f([(x1,y0,z1),(x1,y0,z0),(x1,y1,z0),(x1,y1,z1)],ri,.90)
 f([(x1,y0,z0),(x0,y0,z0),(x0,y1,z0),(x1,y1,z0)],ba,.84)
 f([(x0,y0,z0),(x0,y0,z1),(x0,y1,z1),(x0,y1,z0)],le,.93)
 if top:f([(x0,y1,z1),(x1,y1,z1),(x1,y1,z0),(x0,y1,z0)],roofmat,1)
def hip(x0,x1,z0,z1,y0,y1,mat='roof',ridge=.48,cap=False):
 dx=(x1-x0)*(1-ridge)/2;dz=(z1-z0)*.34
 if x1-x0<z1-z0:dx=(x1-x0)*.34;dz=(z1-z0)*(1-ridge)/2
 a=(x0,y0,z1);b=(x1,y0,z1);c=(x1,y0,z0);d=(x0,y0,z0)
 A=(x0+dx,y1,z1-dz);B=(x1-dx,y1,z1-dz);C=(x1-dx,y1,z0+dz);D=(x0+dx,y1,z0+dz)
 f([a,b,B,A],mat,1);f([b,c,C,B],mat,.90);f([c,d,D,C],mat,.87);f([d,a,A,D],mat,.93);f([A,B,C,D],mat,.94)
def vertical(x0,x1,z,y0,y1,mat,shade=1):
 f([(x0,y0,z),(x1,y0,z),(x1,y1,z),(x0,y1,z)],mat,shade)
# main chamber rectangle: 3 bays east, 6 bay Adelaide north return.
block(-.19,.93,-.79,.54,0,.69,'east','north','quiet','quiet2',top=False)
hip(-.20,.94,-.80,.55,.69,.80,ridge=.62)
# nine-bay lower three-storey wing left along High Road
block(-1.43,-.19,-.32,.54,0,.57,'wing','quiet2','quiet','quiet2',top=False)
hip(-1.44,-.18,-.33,.55,.57,.66,ridge=.59)
# distinct slightly raised left-end pavilion, slate roof (not library)
block(-1.43,-1.12,.10,.56,.57,.61,'quiet2','quiet2','quiet2','quiet2',top=False)
hip(-1.46,-1.09,.07,.58,.61,.72,ridge=.25)
# Adelaide Road rear block, two-storey lower annex; blind upper panels, rusticated lower.
block(.18,.93,-1.73,-.79,0,.48,'quiet','annex','quiet2','quiet',top=False)
hip(.17,.94,-1.74,-.78,.48,.54,ridge=.52)
# side wing to Ruckholt Road: lower range, not separate library; conservative rear geometry.
block(-.75,.18,-1.73,-.93,0,.43,'quiet','quiet2','annex','quiet2',top=False)
hip(-.76,.19,-1.74,-.92,.43,.49,ridge=.62)
# Main central Ionic entrance projects from the street wall, flat stone roof and ornamental pediment above.
block(.18,.57,.54,.65,0,.34,'porch','stone','stone','stone','stone')
vertical(.13,.62,.653,.34,.46,'pediment')
# smaller Adelaide Road entrance on long annex (rotate rectangular porch).
block(.93,1.04,-1.43,-1.17,0,.30,'stone','porch','stone','stone','stone')
# high street decorative gable, plus north side parapet gable, both upright
vertical(.10,.63,.55,.69,.88,'gable')
f([(.942,.69,-.10),(.942,.69,-.59),(.942,.85,-.59),(.942,.85,-.10)],'gable',.90)
# Octagonal corner buttresses and stepped cream stone pinnacles.
def ring(cx,cz,r,y,n=8):
 return [(cx+r*math.cos(2*math.pi*i/n+math.pi/8),y,cz+r*math.sin(2*math.pi*i/n+math.pi/8)) for i in range(n)]
def tier(cx,cz,r0,r1,y0,y1,mat):
 a=ring(cx,cz,r0,y0);b=ring(cx,cz,r1,y1)
 for i in range(8):f([a[i],a[(i+1)%8],b[(i+1)%8],b[i]],mat,[.93,1,.94,.87,.84,.90,.95,.97][i])
for X,Z in [(-.19,.54),(.93,.54),(.93,-.79)]:
 tier(X,Z,.043,.043,0,.69,'brick');tier(X,Z,.052,.048,.69,.73,'stone');tier(X,Z,.038,.037,.73,.81,'brick');tier(X,Z,.042,.025,.81,.84,'stone');tier(X,Z,.025,.008,.84,.91,'stone')
# Timber/lead roof fleche: square louvred lantern, low roof, narrow tapered lead pinnacle.
cx=.37;cz=-.08
block(cx-.055,cx+.055,cz-.055,cz+.055,.78,.89,'lantern','lantern','lantern','lantern',top=False)
tier(cx,cz,.085,.030,.89,.94,'roof');tier(cx,cz,.030,.004,.94,1.03,'roof');tier(cx,cz,.006,.006,1.03,1.06,'stone')
# Height normalized to exact shape height=1.0; bounds must be truthful.
pts=[tuple(a[i:i+3]) for a in faces for i in range(1,len(a),5)]
scale=1/max(p[1] for p in pts)
for a in faces:
 for i in range(1,len(a),5):
  for j in range(3):a[i+j]=round(a[i+j]*scale,5)
pts=[tuple(a[i:i+3]) for a in faces for i in range(1,len(a),5)]
dim=lambda i:round(max(p[i] for p in pts)-min(p[i] for p in pts),5)
shape={'heading':123,'wide':dim(0),'high':dim(1),'deep':dim(2),'faces':faces}
(D/'leyton-town-hall-shape.json').write_text(json.dumps(shape,separators=(',',':'))+'\n')
print('dimensions',shape['wide'],shape['high'],shape['deep'],'faces',len(faces),'atlas',atlas.size,'bytes',(D/'leyton-town-hall.webp').stat().st_size)
