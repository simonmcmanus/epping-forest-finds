/* What the app's solid panel hides of the canvas is not painted while the map moves: a rectangle of the depth buffer, at the near plane
   and with no colour, is written before all else, and the card turns down every pixel under it before it works out its colour. Only
   for a frame that another follows: the picture that the map rests on is whole, so that a panel that moves then uncovers no hole. */
import * as T from 'three';

export function behindPanel(scene) {
  /* left, bottom, right, top of the rectangle, as the card has the screen: -1 to 1 */
  const box = new T.Vector4();
  const mesh = new T.Mesh(
    new T.PlaneGeometry(1, 1),
    new T.ShaderMaterial({
      uniforms: { box: { value: box } },
      side: T.DoubleSide,
      colorWrite: false,
      vertexShader: 'uniform vec4 box;void main(){gl_Position=vec4(mix(box.xy,box.zw,uv),-1.,1.);}',
      fragmentShader: 'void main(){gl_FragColor=vec4(0.);}',
    }),
  );
  mesh.renderOrder = -1000;
  mesh.frustumCulled = false;
  mesh.visible = false;
  scene.add(mesh);
  return {
    /* for the next picture: `hid`, { x, y, w, h } in pixels of a screen `width` by `height`, or null. True when some of it is left out */
    cover(hid, width, height) {
      if (hid) box.set((hid.x / width) * 2 - 1, 1 - ((hid.y + hid.h) / height) * 2, ((hid.x + hid.w) / width) * 2 - 1, 1 - (hid.y / height) * 2);
      return (mesh.visible = !!hid);
    },
    /* so that no other picture of the scene leaves anything out */
    done() {
      mesh.visible = false;
    },
  };
}
