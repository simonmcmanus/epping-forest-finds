"""Rebuild the former King's Head based on packed, unchanged 1277x256 atlas.
Front is King's Green elevation; z+ faces it. Dimensions are illustrative.
The front-right masonry and roof turn the corner in 6 segments, the timber
gables are real upright triangles and two roof slopes, and the low wing is a
separate volume. Every surface is a polygon with UVs in the existing atlas.
"""
import argparse, json, math
from pathlib import Path
ROOT = Path(__file__).resolve().parent
W,H=1277,256
faces=[]
def add(tone, pts, uv):
    assert len(pts)==len(uv) and len(pts)>=3
    faces.append([tone]+[round(v,4) for p,q in zip(pts,uv) for v in (*p,q[0]/W,q[1]/H)])
def wall(a,b,high,uv,tone=1,base=0):
    # a,b horizontal x,z points. uv left,top,right,bottom
    u0,v0,u1,v1=uv
    add(tone,[(a[0],high,a[1]),(b[0],high,b[1]),(b[0],base,b[1]),(a[0],base,a[1])],[(u0,v0),(u1,v0),(u1,v1),(u0,v1)])
def patch(tone, pts, box=(218,60,353,99)):
    u0,v0,u1,v1=box
    if len(pts)==3:add(tone,pts,[(u0,v1),((u0+u1)/2,v0),(u1,v1)])
    else:add(tone,pts,[(u0,v0),(u1,v0),(u1,v1),(u0,v1)])
def roofquad(tone,pts,box=(218,60,353,99),cols=3,rows=2):
    # Tiles repeated without stretching a tiny painted patch over an entire slope.
    def mix(a,b,t):return tuple(x+(y-x)*t for x,y in zip(a,b))
    def pos(i,j):return mix(mix(pts[0],pts[1],i/cols),mix(pts[3],pts[2],i/cols),j/rows)
    for i in range(cols):
        for j in range(rows):
            patch(tone,[pos(i,j),pos(i+1,j),pos(i+1,j+1),pos(i,j+1)],box)

left,right=-.746,.738
front,back=.49,-.53
eave,ridge=.535,.790
cx,cz=.445,.197
r=right-cx
# Front straight façade all through the first two windows; then the curved
# section wraps the arched window and small end window around King's Green.
wall((left,front),(cx,front),eave,(126,110,365,244))
arc=[(cx+r*math.sin(i*math.pi/12),cz+r*math.cos(i*math.pi/12)) for i in range(7)]
for i,(a,b) in enumerate(zip(arc,arc[1:])):
    wall(a,b,eave,(365+i*109/6,110,365+(i+1)*109/6,244),round(1-.13*(i+.5)/6,3))
wall((right,cz),(right,back),eave,(849,138,932,240),.86)
# The side facing Church Hill has the timber gable. The other side is a
# simpler return whose obscured brick detail is taken from the rear image.
wall((left,back),(left,front),eave,(483,124,720,255),.91)
wall((right,back),(left,back),eave,(846,109,1090,240),.92)
# Main roof is pitched, not a giant flat ridge. It has the hipped rounded
# front-right corner and a short conventional ridge over the remaining range.
RL=(-.47,ridge,-.04); RR=(.43,ridge,-.04)
roofquad(1,[RL,RR,(cx,eave,front+.022),(left-.022,eave,front+.022)])
# the curve of the tiled roof follows the masonry eaves
roofarc=[(cx+(r+.018)*math.sin(i*math.pi/12),eave,cz+(r+.018)*math.cos(i*math.pi/12)) for i in range(7)]
for i,(a,b) in enumerate(zip(roofarc,roofarc[1:])):patch(round(.96-.1*i/6,3),[a,RR,b])
patch(.86,[roofarc[-1],RR,(right+.018,eave,back-.018)])
roofquad(.91,[RR,RL,(left-.022,eave,back-.022),(right+.018,eave,back-.022)])
patch(.87,[(left-.022,eave,back-.022),RL,(left-.022,eave,front+.022)])
# Front timbered gable and projected first-floor bay; bay sits directly above
# the recessed front door in the approved painted elevation.
gl,gr,ga=-.817,-.417,-.617
gz=.555; gy=.76
add(1,[(gl,eave,gz),(ga,gy,gz),(gr,eave,gz)],[(109,110),(157,56),(202,110)])
wall((-.763,gz),(-.443,gz),eave,(122,109,193,163),1,base=.328)
# Brick and Tudor timber on narrow bay returns; no transparent paint corners.
wall((-.763,front),(-.763,gz),eave,(122,111,127,161),.88,base=.328)
wall((-.443,gz),(-.443,front),eave,(188,111,193,161),.88,base=.328)
# Cross-gable roofs actually connect to the main ridge, ending at the roof slope.
for side,x in [(0,gl),(1,gr)]:
    patch(.92 if side else .99,[(ga,gy,gz+.018),(ga,ridge-.020,.06),(x,eave,.15),(x,eave,gz+.018)],(212,57,294,101))
# Church Hill left side gable, face and bay are upright (not painted on roofs).
sl,sr,sa=-.20,.205,.003
sx=left-.055
add(.92,[(sx,eave,sl),(sx,.766,sa),(sx,eave,sr)],[(544,124),(599,68),(650,124)])
wall((sx,-.16),(sx,.16),eave,(553,124,645,181),.92,base=.3)
for z in [sl,sr]:
    patch(.89,[(sx,.766,sa),(-.36,.77,sa),(-.41,eave,z),(sx-.014,eave,z)],(635,78,674,109))
# Rear left (in rear view) gable. Its sloping roof intersects the main roof,
# instead of a freestanding rectangular crest that could poke out from above.
bl,br,ba=.082,.67,.36
bz=back-.035
add(.92,[(br,eave,bz),(ba,.79,bz),(bl,eave,bz)],[(870,125),(951,41),(1038,125)])
for x in [bl,br]:
    patch(.88,[(ba,.79,bz),(ba,.78,-.05),(x,eave,-.14),(x,eave,bz-.012)],(998,72,1039,101))
# One-storey wing, notable front bay, rear long window and lower roof.
wl,wr=-1.245,-.70
wf,wb=.485,-.455
wh=.32; rh=.54
wall((wl,wf),(wr,wf),wh,(9,169,118,244),1)
wall((wr,wb),(wl,wb),wh,(1095,138,1272,239),.92)
wall((wl,wb),(wl,wf),wh,(724,189,838,255),.9)
wall((wr,wf),(wr,wb),wh,(707,189,735,255),.86)
# Wing's hipped roof, true narrow ridge running away from the street.
q0=((wl+wr)/2,rh,.28);q1=((wl+wr)/2,rh,-.25)
patch(.98,[(wl-.018,wh,wf+.018),q0,(wr+.018,wh,wf+.018)],(19,143,94,166))
patch(.88,[(wr+.018,wh,wb-.018),q1,(wl-.018,wh,wb-.018)],(19,143,94,166))
rooftile=(753,150,789,174)
roofquad(.91,[q0,q1,(wl-.018,wh,wb-.018),(wl-.018,wh,wf+.018)],rooftile,2,2)
roofquad(.89,[q1,q0,(wr+.018,wh,wf+.018),(wr+.018,wh,wb-.018)],rooftile,2,2)
# Four recognizable chimney stacks; use the actual painted fronts and side
# strips. Each begins beneath roof slopes so it never floats.
def chimney(x,z,w,foot,top,uv):
    u0,v0,u1,v1=uv; half=w/2
    corners=[(x-half,z+half),(x+half,z+half),(x+half,z-half),(x-half,z-half)]
    for i,(a,b) in enumerate(zip(corners,corners[1:]+corners[:1])):
        wall(a,b,top,uv,[1,.85,.90,.86][i],base=foot)
    patch(.79,[(x-half,top,z-half),(x+half,top,z-half),(x+half,top,z+half),(x-half,top,z+half)],(u0,v0+4,u1,v0+9))
chimney(-.61,-.01,.09,.61,.94,(146,21,159,55))
chimney(-.035,-.12,.16,.68,.982,(279,11,305,47))
chimney(.16,.06,.075,.64,.91,(330,24,341,47))
chimney(.52,-.055,.17,.65,.995,(405,9,431,46))
chimney(-1.04,-.21,.09,.39,.75,(48,73,62,103))
# Metadata matches measured extents. Mesh centering is handled by shaped.js.
allpts=[f[i:i+3] for f in faces for i in range(1,len(f),5)]
ext=[max(p[k] for p in allpts)-min(p[k] for p in allpts) for k in range(3)]
shape={'heading':-8,'wide':round(ext[0],4),'high':round(ext[1],4),'deep':round(ext[2],4),'faces':faces}
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--output', type=Path, default=ROOT/'zizzi-revised-shape.json')
args = parser.parse_args()
args.output.write_text(json.dumps(shape,separators=(',',':'))+'\n')
print(shape['wide'],shape['high'],shape['deep'],len(faces))
