import * as THREE from '../vendor/three.module.js';

// Scene -> HDR buffer (anti-aliased, with depth) -> ambient occlusion ->
// tone-mapped picture. Every view goes through here so they all look alike.

const VERT = 'varying vec2 uv0; void main(){ uv0 = uv; gl_Position = vec4(position.xy, 0., 1.); }';

export class Pipeline {
  constructor(renderer) {
    this.r = renderer;
    this.opts = { samples: 4, ao: true, taps: 12, shadowEvery: 1 };
    this.count = 0;
    renderer.shadowMap.autoUpdate = false; // render() decides
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 2);
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.quad.frustumCulled = false;
    this.stage = new THREE.Scene();
    this.stage.add(this.quad);
    const proj = { depth: { value: null }, near: { value: 0.05 }, far: { value: 1500 } };
    this.aoMat = new THREE.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      defines: { TAPS: 12 },
      uniforms: { ...proj, tan: { value: new THREE.Vector2() }, texel: { value: new THREE.Vector2() } },
      vertexShader: VERT,
      fragmentShader: `varying vec2 uv0; uniform sampler2D depth; uniform float near, far; uniform vec2 tan, texel;
      float lin(vec2 u){ float z = texture2D(depth, u).r * 2. - 1.; return 2. * near * far / (far + near - z * (far - near)); }
      // read at texel centres: this pass is half size, so its own pixels sit between them
      vec3 at(vec2 u){ u = (floor(u / texel) + .5) * texel; float z = lin(u); return vec3((u * 2. - 1.) * tan * z, -z); }
      void main(){
        vec2 c0 = (floor(uv0 / texel) + .5) * texel;
        vec3 p = at(c0);
        float z = -p.z;
        if (z > 170.) { gl_FragColor = vec4(1.); return; }
        vec3 l = p - at(c0 - vec2(texel.x, 0.)), r = at(c0 + vec2(texel.x, 0.)) - p;
        vec3 d = p - at(c0 - vec2(0., texel.y)), u = at(c0 + vec2(0., texel.y)) - p;
        vec3 n = normalize(cross(abs(l.z) < abs(r.z) ? l : r, abs(d.z) < abs(u.z) ? d : u));
        float R = .55 + z * .022;                       // metres; grows a little with distance
        float px = min(R / (z * tan.y) * .5, .12);      // in screen heights
        float spin = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) * 6.2832;
        float occ = 0.;
        for (int i = 0; i < TAPS; i++) {
          float f = (float(i) + .5) / float(TAPS);
          float a = spin + float(i) * 2.39996;
          vec2 o = vec2(cos(a) * tan.y / tan.x, sin(a)) * px * sqrt(f);
          vec2 q = c0 + o;
          if (q.x < 0. || q.y < 0. || q.x > 1. || q.y > 1.) continue;
          vec3 v = at(q) - p;
          float len = length(v);
          occ += max(0., dot(v, n) / max(len, .001) - .12) * (1. - smoothstep(R * .6, R * 1.6, len));
        }
        float ao = clamp(1. - occ / float(TAPS) * 2.3, 0., 1.);
        gl_FragColor = vec4(mix(ao, 1., smoothstep(110., 170., z)), 0., 0., 1.);
      }`,
    });
    this.outMat = new THREE.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      uniforms: {
        ...proj,
        frame: { value: null },
        ao: { value: null },
        useAo: { value: 0 },
        aoTexel: { value: new THREE.Vector2() },
        exposure: { value: 1.28 },
        sharp: { value: 0.1 },
      },
      vertexShader: VERT,
      fragmentShader: `varying vec2 uv0; uniform sampler2D frame, ao, depth; uniform float near, far, exposure, useAo, sharp; uniform vec2 aoTexel;
      float lin(vec2 u){ float z = texture2D(depth, u).r * 2. - 1.; return 2. * near * far / (far + near - z * (far - near)); }
      vec3 film(vec3 x){ return clamp(x * (2.51 * x + .03) / (x * (2.43 * x + .59) + .14), 0., 1.); }
      void main(){
        vec3 c = texture2D(frame, uv0).rgb;
        float shade = 1.;
        if (useAo > .5) {
          float z = lin(uv0), sum = 0., w = 0.;
          for (int i = -2; i < 2; i++) for (int j = -2; j < 2; j++) {
            vec2 u = uv0 + (vec2(float(i), float(j)) + .5) * aoTexel;
            float k = 1. / (.02 + abs(lin(u) - z) / z);
            sum += k * texture2D(ao, u).r; w += k;
          }
          shade = sum / w;
          c *= mix(vec3(.10, .12, .17), vec3(1.), shade); // open shade is slightly blue
          shade = mix(.35, 1., shade);
        }
        c = film(max(c, 0.) * exposure);
        // Sharpen by local contrast (as in contrast adaptive sharpening): crisp
        // detail without halos, and it makes up for a picture enlarged to the screen.
        vec2 px = 1. / vec2(textureSize(frame, 0));
        vec3 n = film(max(texture2D(frame, uv0 + vec2(0., px.y)).rgb, 0.) * exposure), s = film(max(texture2D(frame, uv0 - vec2(0., px.y)).rgb, 0.) * exposure);
        vec3 e = film(max(texture2D(frame, uv0 + vec2(px.x, 0.)).rgb, 0.) * exposure), w = film(max(texture2D(frame, uv0 - vec2(px.x, 0.)).rgb, 0.) * exposure);
        n *= shade; s *= shade; e *= shade; w *= shade; // neighbours lie in the same shade
        float lo = min(min(min(n.g, s.g), min(e.g, w.g)), c.g), hi = max(max(max(n.g, s.g), max(e.g, w.g)), c.g);
        float k = -sqrt(clamp(min(lo, 1. - hi) / max(hi, .001), 0., 1.)) * sharp;
        c = clamp((c + k * (n + s + e + w)) / (1. + 4. * k), 0., 1.);
        gl_FragColor = vec4(c, 1.);
        #include <colorspace_fragment>
      }`,
    });
  }
  resize(w, h) {
    if (this.w === w && this.h === h && this.scene) return;
    this.w = w;
    this.h = h;
    this.dispose();
    const depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
    this.scene = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType,
      samples: this.opts.samples,
      depthTexture,
    });
    if (this.opts.ao) {
      this.ao = new THREE.WebGLRenderTarget(Math.ceil(w / 2), Math.ceil(h / 2), { depthBuffer: false });
    }
  }
  dispose() {
    this.scene?.depthTexture?.dispose();
    this.scene?.dispose();
    this.ao?.dispose();
    this.scene = this.ao = null;
  }
  setQuality(opts) {
    Object.assign(this.opts, opts);
    this.count = 0; // the shadow map may be new
    if (this.aoMat.defines.TAPS !== this.opts.taps) {
      this.aoMat.defines.TAPS = this.opts.taps;
      this.aoMat.needsUpdate = true;
    }
    this.dispose();
    if (this.w) this.resize(this.w, this.h);
  }
  pass(material, target) {
    this.quad.material = material;
    this.r.setRenderTarget(target);
    this.r.render(this.stage, this.cam);
  }
  // Draw everything once, seen or not, so shaders are built and meshes are
  // uploaded before the flight instead of as short freezes during it.
  warm(scene, cams) {
    const hidden = [];
    const culled = [];
    scene.traverse((o) => {
      if (!o.visible) hidden.push(o);
      if (o.frustumCulled) culled.push(o);
    });
    for (const o of hidden) o.visible = true;
    for (const o of culled) o.frustumCulled = false;
    for (const cam of cams) {
      this.count = 0;
      this.render(scene, cam);
    }
    for (const o of hidden) o.visible = false;
    for (const o of culled) o.frustumCulled = true;
    this.count = 0;
  }
  render(scene, cam, target = null) {
    const r = this.r;
    if (this.count++ % this.opts.shadowEvery === 0 || this.eager) r.shadowMap.needsUpdate = true;
    r.setRenderTarget(this.scene);
    r.render(scene, cam);
    const u = this.aoMat.uniforms;
    u.depth.value = this.scene.depthTexture;
    u.near.value = cam.near;
    u.far.value = cam.far;
    if (this.ao) {
      const e = cam.projectionMatrix.elements;
      u.tan.value.set(1 / e[0], 1 / e[5]);
      u.texel.value.set(1 / this.w, 1 / this.h);
      this.pass(this.aoMat, this.ao);
      this.outMat.uniforms.ao.value = this.ao.texture;
      this.outMat.uniforms.aoTexel.value.set(1 / this.ao.width, 1 / this.ao.height);
    }
    this.outMat.uniforms.useAo.value = this.ao ? 1 : 0;
    this.outMat.uniforms.frame.value = this.scene.texture;
    this.pass(this.outMat, target);
    r.setRenderTarget(null);
  }
}
