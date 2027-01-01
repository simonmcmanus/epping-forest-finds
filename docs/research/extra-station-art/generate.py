from PIL import Image,ImageDraw,ImageFont
import json,math,random,pathlib
D=pathlib.Path(__file__).parent; OUT=D/'out'; OUT.mkdir(exist_ok=True)
random.seed(7)
F='/usr/share/fonts/truetype/dejavu/DejaVuSansCondensed-Bold.ttf'
def font(n):return ImageFont.truetype(F,n)
def brick(im,box,col,step=8):
 d=ImageDraw.Draw(im);x,y,x1,y1=box;d.rectangle(box,fill=col)
 for j,yy in enumerate(range(y,y1,step)):
  for xx in range(x-(step if j%2 else 0),x1,step*2):
   a=max(x,xx);b=min(x1,xx+step*2-1);v=random.randint(-11,11);c=tuple(max(0,min(255,k+v)) for k in col);d.rectangle((a,yy,b,min(y1,yy+step-2)),fill=c)
def txt(d,x,y,s,n,fill=(246,242,227)):
 d.text((x,y),s,font=font(n),fill=fill,anchor='mm')
def arch(d,box,fill,outline):
 x,y,x2,y2=box;w=x2-x;d.pieslice((x,y,x2,y+w),180,360,fill=fill,outline=outline,width=3);d.rectangle((x,y+w/2,x2,y2),fill=fill,outline=outline,width=2)
def front(id,w,h):
 im=Image.new('RGBA',(w,h));d=ImageDraw.Draw(im)
 if id=='station-blackhorse-road':
  brick(im,(2,int(h*.25),w-3,h-2),(102,89,78),5);d=ImageDraw.Draw(im)
  d.rectangle((0,int(h*.11),w-1,int(h*.25)),fill=(207,201,185),outline=(126,128,124),width=2)
  for x in range(1,w,45):d.line((x,int(h*.11),x,int(h*.25)),fill=(158,155,145),width=2)
  d.rectangle((0,int(h*.25),w-1,int(h*.34)),fill=(39,58,109));txt(d,w*.5,h*.295,'BLACKHORSE ROAD STATION',max(8,int(h*.064)))
  d.rectangle((int(w*.08),int(h*.43),int(w*.33),h-3),fill=(31,43,43),outline=(168,164,153),width=3)
  for x in (int(w*.16),int(w*.25)):d.line((x,int(h*.43),x,h-3),fill=(146,151,140),width=3)
  d.rectangle((int(w*.35),int(h*.43),int(w*.65),h-5),fill=(30,80,113))
  for x in range(int(w*.36),int(w*.65),11):
   for y in range(int(h*.45),h-8,10):d.line((x,y,x+8,y,x+8,y+7),fill=(44,122,157),width=2)
  # Simplified motif rather than copying the protected mural: a dark horse silhouette on blue panel.
  X=int(w*.77);Y=int(h*.45);S=int(h*.32);d.rectangle((X-3,Y-3,X+S+3,Y+S+3),fill=(190,189,173));d.rectangle((X,Y,X+S,Y+S),fill=(68,150,172));d.ellipse((X+S*.16,Y+S*.38,X+S*.72,Y+S*.69),fill=(51,54,52));d.polygon([(X+S*.60,Y+S*.51),(X+S*.64,Y+S*.22),(X+S*.79,Y+S*.14),(X+S*.9,Y+S*.25),(X+S*.74,Y+S*.38),(X+S*.76,Y+S*.61)],fill=(51,54,52));d.line((X+S*.25,Y+S*.63,X+S*.13,Y+S*.90),fill=(51,54,52),width=4);d.line((X+S*.58,Y+S*.63,X+S*.7,Y+S*.90),fill=(51,54,52),width=4);d.line((X+S*.22,Y+S*.43,X+S*.04,Y+S*.57),fill=(51,54,52),width=4)
  d.rectangle((0,h-8,w-1,h-1),fill=(156,150,137))
 elif id=='station-st-james-street':
  brick(im,(2,int(h*.15),w-3,h-2),(145,126,89),7);d=ImageDraw.Draw(im)
  d.rectangle((1,int(h*.14),w-2,int(h*.23)),fill=(139,121,88));d.line((2,int(h*.34),w-3,int(h*.34)),fill=(90,78,56),width=6);d.line((2,int(h*.36),w-3,int(h*.36)),fill=(175,153,109),width=3)
  d.rectangle((2,int(h*.79),w-3,h-1),fill=(69,70,66));
  # actual retained Gothic shop bay parapet and red/sandstone arches.
  X=int(w*.07);W=int(w*.32);d.rectangle((X,int(h*.24),X+W,h-2),fill=(151,132,98));d.pieslice((X,int(h*.06),X+W,int(h*.42)),180,360,fill=(149,129,96),outline=(182,172,139),width=6);arch(d,(X+int(W*.20),int(h*.37),X+int(W*.80),int(h*.78)),(68,82,79),(162,91,68));
  d.rectangle((X+int(W*.1),int(h*.62),X+int(W*.9),int(h*.70)),fill=(70,85,75));txt(d,X+W/2,h*.66,'SHOP',9)
  X=int(w*.58); W=int(w*.29); arch(d,(X,int(h*.39),X+W,h-3),(34,47,50),(170,94,69));d.line((X+W/2,int(h*.49),X+W/2,int(h*.69)),fill=(170,174,160),width=3);d.rectangle((X,int(h*.65),X+W,int(h*.72)),fill=(211,113,36));txt(d,X+W/2,h*.685,'ST JAMES STREET',max(7,int(W*.075)));d.rectangle((X+3,int(h*.74),X+W-3,h-3),outline=(177,175,154),width=3)
  for y in (int(h*.44),int(h*.73)):d.rectangle((int(w*.91),y,w-5,y+int(h*.12)),fill=(222,216,198),outline=(112,110,104))
 elif id=='station-lea-bridge':
  # Open Argall Way entrance: only low brick retaining wall, yellow steel rails and actual station sign.
  brick(im,(1,int(h*.78),w-2,h-2),(133,119,94),6);d=ImageDraw.Draw(im);d.rectangle((1,int(h*.75),w-2,int(h*.78)),fill=(180,165,135));
  for y in (int(h*.63),int(h*.72)):d.line((1,y,w-2,y),fill=(218,176,36),width=4)
  for x in range(2,w-1,max(8,int(w/8))):d.line((x,int(h*.63),x,int(h*.77)),fill=(225,179,41),width=4)
  x=int(w*.83);d.rectangle((x,int(h*.15),x+4,h-2),fill=(104,111,107));d.rectangle((x-int(w*.11),int(h*.04),x+int(w*.11),int(h*.30)),fill=(244,240,224),outline=(116,118,111));d.rectangle((x-int(w*.11),int(h*.04),x+int(w*.11),int(h*.19)),fill=(188,48,44));d.line((x-int(w*.08),int(h*.10),x+int(w*.08),int(h*.10)),fill='white',width=3);d.line((x-int(w*.06),int(h*.14),x+int(w*.06),int(h*.14)),fill='white',width=3);txt(d,x,h*.245,'LEA BRIDGE',max(7,int(h*.07)))
 return im
# A genuine multi-part mesh, not billboards; the face texture is drawn independently, and sides/rear painted from solid materials.
# Coordinates in metres; atlas face UVs use a custom procedural texture sheet.
def generate(id,width,depth,height,heading):
 h=240;w=max(180,round(h*width/height));w=min(w,960);im=front(id,w,h)
 # compact atlas front/back/side + small material swatches; manually drawn surfaces and actual openings
 sidew=max(40,round(w*depth/width));sidew=min(sidew,960)
 side=Image.new('RGBA',(sidew,h));ds=ImageDraw.Draw(side)
 if id=='station-lea-bridge':
  brick(side,(0,int(h*.78),sidew-1,h-1),(133,119,94),6);ds.line((0,int(h*.63),sidew-1,int(h*.63)),fill=(218,176,36),width=4);ds.line((0,int(h*.72),sidew-1,int(h*.72)),fill=(218,176,36),width=4)
  for x in range(2,sidew-1,max(8,sidew//5)):ds.line((x,int(h*.63),x,int(h*.78)),fill=(218,176,36),width=4)
 else:
  c=(102,89,78) if id=='station-blackhorse-road' else (145,126,89);brick(side,(0,int(h*.14),sidew-1,h-1),c,6);ds.rectangle((0,int(h*.1),sidew-1,int(h*.23)),fill=(201,195,177) if id=='station-blackhorse-road' else (137,119,88));ds.rectangle((0,h-8,sidew-1,h-1),fill=(113,108,94))
 atlas=Image.new('RGBA',(w+sidew+32,h));atlas.paste(im,(0,0));atlas.paste(side,(w,0));d=ImageDraw.Draw(atlas);d.rectangle((w+sidew,0,w+sidew+31,h-1),fill=(136,129,110));d.rectangle((w+sidew,0,w+sidew+31,80),fill=(172,162,145));d.rectangle((w+sidew,81,w+sidew+31,160),fill=(216,174,35));d.rectangle((w+sidew,161,w+sidew+31,h-1),fill=(88,91,86))
 faces=[];unit=max(width,height,depth)/2 # normalized to allow high<1; actual fitting width uses shape.wide
 def f(v,kind='plain',shade=1):
  out=[shade];A=atlas.width
  for x,y,z in v:
   if kind=='front':u=(x/width+.5)*(w-1)/A;vv=(1-y/height)*(h-1)/h
   elif kind=='side':u=(w+(z/depth+.5)*(sidew-1))/A;vv=(1-y/height)*(h-1)/h
   else:u=(w+sidew+8)/A;vv={'plain':.15,'yellow':.45,'dark':.85}.get(kind,.15)
   out += [round(x/unit,5),round(y/unit,5),round(z/unit,5),round(u,6),round(vv,6)]
  faces.append(out)
 def box(x0,x1,y0,y1,z0,z1,frontkind='front',sidekind='side',top='plain',back='side'):
  f([(x0,y0,z1),(x1,y0,z1),(x1,y1,z1),(x0,y1,z1)],frontkind,1);f([(x1,y0,z0),(x0,y0,z0),(x0,y1,z0),(x1,y1,z0)],back,.90);f([(x0,y0,z0),(x0,y0,z1),(x0,y1,z1),(x0,y1,z0)],sidekind,.84);f([(x1,y0,z1),(x1,y0,z0),(x1,y1,z0),(x1,y1,z1)],sidekind,.84);f([(x0,y1,z1),(x1,y1,z1),(x1,y1,z0),(x0,y1,z0)],top,.93)
 X=width/2;Z=depth/2;H=height
 if id=='station-blackhorse-road':
  # Follow the actual stepped OSM building walls, not an enclosing box.
  points=[(-0.0411959, 51.5870289), (-0.0409806, 51.5870536), (-0.0407568, 51.5870794), (-0.0407505, 51.5870585), (-0.0407452, 51.5870411), (-0.0407388, 51.5870419), (-0.0407278, 51.5870094), (-0.0407748, 51.5870032), (-0.0407477, 51.5869133), (-0.0406881, 51.5869204), (-0.0406791, 51.5868914), (-0.040667, 51.5868505), (-0.0407337, 51.5868427), (-0.0407254, 51.5868151), (-0.0408764, 51.5867975), (-0.0408838, 51.5868222), (-0.0410078, 51.5868078), (-0.0410271, 51.5868718), (-0.04114, 51.5868598), (-0.041138, 51.5868531), (-0.0411596, 51.5868506), (-0.0411712, 51.5868492), (-0.0411715, 51.5867821), (-0.0413369, 51.5867824), (-0.0413368, 51.5868259), (-0.0413282, 51.5868259), (-0.0413703, 51.5869647), (-0.041372, 51.5869701), (-0.0413022, 51.5869787), (-0.0411845, 51.586993), (-0.0411938, 51.5870221)]
  a=math.radians(heading);C=(-.0410309591,51.5869138)
  poly=[((x-C[0])*69000*math.cos(a)+(y-C[1])*111200*math.sin(a),(x-C[0])*69000*math.sin(a)-(y-C[1])*111200*math.cos(a)) for x,y in points]
  area=sum(p[0]*q[1]-q[0]*p[1] for p,q in zip(poly,poly[1:]+poly[:1]));poly=poly if area>0 else poly[::-1]
  def cross(a,b,c):return (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])
  # Triangulate the concave outline using local ears, skipping only collinear points.
  rem=list(range(len(poly)));tri=[]
  while len(rem)>3:
   for j,i in enumerate(rem):
    k,l=rem[j-1],rem[(j+1)%len(rem)];p,q,r=poly[k],poly[i],poly[l];turn=cross(p,q,r)
    if turn<1e-8:continue
    if any(all(x>=-1e-8 for x in (cross(p,q,poly[h]),cross(q,r,poly[h]),cross(r,p,poly[h]))) for h in rem if h not in (i,k,l)):continue
    tri.append((p,q,r));rem.pop(j);break
   else:break
  if len(rem)==3:tri.append(tuple(poly[i] for i in rem))
  assert len(tri)==len(poly)-2,(len(tri),len(poly))
  for p,q in zip(poly,poly[1:]+poly[:1]):
   dx,dz=q[0]-p[0],q[1]-p[1];kind='front' if dx<0 and abs(dx)>abs(dz) else 'side';f([(p[0],0,p[1]),(q[0],0,q[1]),(q[0],H,q[1]),(p[0],H,p[1])],kind,1 if kind=='front' else .86)
  for p,q,r in tri:f([(p[0],H,p[1]),(q[0],H,q[1]),(r[0],H,r[1])],'plain',.92)
 elif id=='station-st-james-street':
  box(-X,X,0,H*.85,-Z,Z*.60);box(-X*.85,-X*.18,0,H*.94,Z*.60,Z);box(-X,X,H*.85,H,-Z,Z*.60)
 else:
  # Two low brick retaining walls with open space between them (not a fictitious building).
  box(-X,X,0,H*.22,Z*.8,Z,frontkind='front',sidekind='plain');box(-X,X,0,H*.22,-Z,-Z*.8,frontkind='front',sidekind='plain');
  for z in (-Z*.86,Z*.86):
   for x in [(-X+i*width/8) for i in range(9)]:box(x-.04,x+.04,H*.22,H*.38,z-.04,z+.04,'yellow','yellow','yellow','yellow')
   for y in (H*.30,H*.38):box(-X,X,y-.035,y+.035,z-.035,z+.035,'yellow','yellow','yellow','yellow')
  x=X*.68; box(x-.045,x+.045,0,H*.95,Z*.70-.04,Z*.70+.04,'dark','dark','dark','dark');box(x-width*.11,x+width*.11,H*.70,H*.96,Z*.70-.05,Z*.70+.05,'front','dark','plain','front')
 shape={'heading':heading,'size':1,'wide':round(width/unit,5),'deep':round(depth/unit,5),'high':round(height/unit,5),'faces':faces}
 if id=='station-blackhorse-road':shape['footprint']=[[round(x/unit,5),round(z/unit,5)] for x,z in poly]
 # 3 view source sprites available to future art editors, use matching baseline and transparent padding.
 def sprite(a):
  a=a.copy();a.thumbnail((476,476));b=Image.new('RGBA',(512,512));b.paste(a,((512-a.width)//2,480-a.height));return b
 sprite(im).save(OUT/(id+'-front.png'));sprite(side).save(OUT/(id+'-side.png'));sprite(side).save(OUT/(id+'-back.png'))
 atlas.save(OUT/(id+'-atlas.webp'),quality=74,method=6)
 # Cropped front for app fallback, compact independent sizes.
 im=im.crop(im.getbbox())
 for suffix,maxh,lim in [('local',160,9216),('close',384,28672),('icon',192,8704)]:
  a=im.copy();a.thumbnail((900 if suffix!='icon' else 192,maxh));q=86
  p=OUT/(id+'-'+suffix+'.webp');a.save(p,quality=q,method=6)
  while p.stat().st_size>lim and q>42:q-=5;a.save(p,quality=q,method=6)
 return shape
S={'station-blackhorse-road':(29.32,46.84,5.2,-79.506),'station-st-james-street':(13,5.8,6.2,-157),'station-lea-bridge':(16.6,5.2,3.7,159)}
(OUT/'shapes.json').write_text(json.dumps({k:generate(k,*v) for k,v in S.items()},separators=(',',':'))+'\n')
