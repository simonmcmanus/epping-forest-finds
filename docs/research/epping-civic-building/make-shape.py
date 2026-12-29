"""Reconstruct the listed Epping civic building from the existing original atlas.
The adjacent 323 High Street house is excluded. Dimensions approximate the listed footprint.
"""
import json,math
W,H=1094,158
faces=[]
def face(points,box,shade=1):
 l,t,r,b=box; uv=[(l,t),(r,t),(r,b),(l,b)]
 faces.append([shade]+[round(v,5) for p,(u,w) in zip(points,uv) for v in (*p,u/W,w/H)])
def front(x0,x1,z,y0,y1,rect): face([(x0,y1,z),(x1,y1,z),(x1,y0,z),(x0,y0,z)],rect)
def back(x0,x1,z,y0,y1,rect): face([(x1,y1,z),(x0,y1,z),(x0,y0,z),(x1,y0,z)],rect,.91)
def side(x,z0,z1,y0,y1,rect): face([(x,y1,z0),(x,y1,z1),(x,y0,z1),(x,y0,z0)],rect,.86)
def roof(x0,x1,z0,z1,y,rect=(299,74,340,81)): face([(x0,y,z0),(x1,y,z0),(x1,y,z1),(x0,y,z1)],rect,.82)
def X(px):return (px-70)/417*3.3-1.65
for a,b in [(70,88),(88,136),(136,180),(180,275),(275,397),(397,487)]:
 front(X(a),X(b),.18,0,.54,(a,74,b,157))
back(-1.65,1.65,-.53,0,.54,(623,74,1023,157))
side(-1.65,-.53,.18,0,.54,(490,77,550,157));side(1.65,.18,-.53,0,.54,(490,77,550,157));roof(-1.65,1.65,-.53,.18,.54)
a,b=X(88),X(136); z0,z1=.03,.49
front(a,b,z1,0,1,(88,0,136,157));back(a,b,z0,0,1,(950,0,999,157));side(a,z0,z1,0,1,(575,0,623,157));side(b,z1,z0,0,1,(575,0,623,157));roof(a,b,z0,z1,1,(96,1,128,10))
a,b=X(180),X(275); c=(a+b)/2;r=(b-a)/2
pts=[(c-r*math.cos(i*math.pi/10),.18+.35*math.sin(i*math.pi/10)) for i in range(11)]
for i,((x,z),(xx,zz)) in enumerate(zip(pts,pts[1:])):
 u0,u1=180+95*i/10,180+95*(i+1)/10
 face([(x,.59,z),(xx,.59,zz),(xx,0,zz),(x,0,z)],(u0,69,u1,157),.96)
 face([(c,.59,.18),(x,.59,z),(xx,.59,zz)],(208,69,248,76),.82)
a,b=X(397),X(487);z0,z1=.18,.38
front(a,b,z1,0,.60,(397,63,487,157));side(a,z0,z1,0,.60,(399,65,416,157));side(b,z1,z0,0,.60,(470,65,486,157));roof(a,b,z0,z1,.60,(410,65,470,72))
print(json.dumps(dict(wide=3.3,high=1,deep=1.06,heading=51.4,faces=faces),separators=(',',':')))
