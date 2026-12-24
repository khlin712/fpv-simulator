import * as THREE from '../vendor/three.module.js';
import { SUN, shared } from './surfaces.js';
import { photo } from './kit.js';

export const HAZE = new THREE.Color('#bccbd8'); // horizon colour, also the fog

// Photographed sky (upper half of a panorama, turned so its sun stands where
// the scene's sun is). skyAt() is also what water and paint reflect.
const SUN_AT = 0.5995; // where the photo has its sun, 0..1 around the horizon
export const GLSL_SKY = `
uniform sampler2D uSky; uniform vec3 uHaze;
vec3 skyAt(vec3 d){
  vec2 u = vec2(atan(d.z, d.x) / 6.28318 + ${(SUN_AT - Math.atan2(SUN.z, SUN.x) / (2 * Math.PI)).toFixed(5)}, asin(clamp(d.y, 0., 1.)) / 1.5708);
  vec3 c = pow(textureLod(uSky, vec2(u.x, clamp(u.y, .004, .996)), 0.).rgb, vec3(2.6)) * 4.;
  float g = dot(c, vec3(.3, .55, .15));
  c = max(mix(vec3(g), c, 1.75), 0.) * vec3(1.32, 1.42, 1.62);
  return mix(uHaze, c, smoothstep(.0, .13, d.y));
}`;
export const skyUniforms = () => ({ uSky: { value: photo.sky }, uHaze: { value: HAZE } });

function skyMesh(radius, sunDisc = true) {
  return new THREE.Mesh(
    new THREE.SphereGeometry(radius, 32, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: { ...skyUniforms(), uNoise: shared.uNoise, sun: { value: SUN } },
      vertexShader: 'varying vec3 dir; void main(){dir=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);gl_Position.z=gl_Position.w*.999999;}',
      fragmentShader: `varying vec3 dir; uniform vec3 sun; uniform sampler2D uNoise; ${GLSL_SKY}
      void main(){
        vec3 d = normalize(dir);
        // finer wisps than the photo holds: frayed edges and a little grain in the clouds
        vec2 w = d.xz / (d.y + .35);
        vec4 f = texture2D(uNoise, w * 1.7), g = texture2D(uNoise, w * 5.3 + .4);
        vec3 c = skyAt(normalize(d + .0045 * (f.rgb - .5) + .0022 * (g.gbr - .5)));
        float cloud = smoothstep(.55, 1.05, c.r / max(c.b, .001));
        c *= 1. + cloud * (.16 * (f.g - .5) + .12 * (g.b - .5));
        ${sunDisc ? 'c += vec3(9., 8., 6.) * smoothstep(.9991, .9996, dot(d, sun));' : 'if (d.y < 0.) c = mix(uHaze * .5, vec3(.085, .095, .045), smoothstep(0., -.15, d.y));'}
        gl_FragColor = vec4(c, 1.);
      }`,
    }),
  );
}

// What shiny things mirror: the sky above, the field below.
export function reflections(renderer) {
  const s = new THREE.Scene();
  s.add(skyMesh(50, false));
  const gen = new THREE.PMREMGenerator(renderer);
  const { texture } = gen.fromScene(s, 0, 0.1, 100);
  gen.dispose();
  return texture;
}

export function addSky(scene) {
  const sky = skyMesh(1000);
  sky.renderOrder = 2; // last: only where nothing stands in front
  sky.userData.noBake = true;
  scene.add(sky);
  return (dt, t, cam) => {
    sky.position.copy(cam.position);
    shared.uTime.value += dt;
  };
}

export function skyline(scene) {
  const update = addSky(scene);

  // One continuous range outside the flight boundary: wooded foothills that
  // climb to bare rock and snow, shaded per pixel and fading into the haze.
  const A = 560;
  const B = 44;
  const pts = [];
  const idx = [];
  const wave = (a, k, o) => Math.sin(a * k + o);
  const ridge = (a, r) => {
    const x = Math.cos(a) * r * 0.0105;
    const y = Math.sin(a) * r * 0.0105;
    let sum = 0;
    let amp = 1;
    let f = 1;
    let keep = 1;
    for (let o = 0; o < 6; o++) {
      const v = 1 - Math.abs(Math.sin(x * f + 1.7 * Math.sin(y * f * 0.8 + o * 2.1) + o * 4.2) * Math.cos(y * f * 0.93 - 1.3 * Math.sin(x * f * 0.7 + o)));
      sum += amp * v * v * keep;
      keep = 0.35 + 0.65 * v;
      amp *= 0.42;
      f *= 1.93;
    }
    return sum / 1.6;
  };
  for (let j = 0; j < B; j++) {
    const t = j / (B - 1);
    const r = 256 + 520 * t ** 1.25;
    for (let i = 0; i < A; i++) {
      const a = (i / A) * Math.PI * 2;
      const range = 0.78 + 0.16 * wave(a, 3, 0.6) + 0.12 * wave(a, 5, 2.2);
      const rise = THREE.MathUtils.smoothstep(t, 0, 0.62);
      const y = -1.5 + 9 * THREE.MathUtils.smoothstep(t, 0, 0.12) * (0.4 + ridge(a, r)) + 150 * range * rise ** 1.3 * (0.34 + 0.66 * ridge(a, r) ** 0.85);
      pts.push(Math.cos(a) * r, y, Math.sin(a) * r);
      if (j) {
        const k = j * A + i;
        const l = j * A + ((i + 1) % A);
        idx.push(k - A, k, l - A, l - A, k, l);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const range = new THREE.Mesh(
    geo,
    new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms: { uNoise: shared.uNoise, sun: { value: SUN }, haze: { value: HAZE } },
      vertexShader: `varying vec3 vP, vN; void main(){
        vP = (modelMatrix * vec4(position, 1.)).xyz; vN = normal;
        gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.); }`,
      fragmentShader: `varying vec3 vP, vN; uniform sampler2D uNoise; uniform vec3 sun, haze;
      void main(){
        vec3 n = normalize(vN); if (n.y < 0.) n = -n;
        float slope = n.y;
        vec4 a = texture2D(uNoise, vP.xz * .006), b = texture2D(uNoise, vP.xz * .034), e = texture2D(uNoise, vec2(vP.y * .03, (vP.x + vP.z) * .009));
        vec4 s1 = texture2D(uNoise, vP.xz * .11 + vP.y * .02), s2 = texture2D(uNoise, vP.xz * .29 + vP.y * .05);
        float near = 1. - smoothstep(350., 900., length(vP - cameraPosition));
        // crags and tree tops tilt the surface locally
        n = normalize(n + (.22 + .2 * near) * vec3(s1.g - .5, .3 * (s1.b - .5), s1.a - .5) + .25 * near * vec3(s2.g - .5, 0., s2.a - .5));
        n = normalize(n + .55 * vec3(b.g - .5, 0., b.a - .5) + .30 * vec3(a.g - .5, 0., a.a - .5));
        float line = vP.y + 46. * (a.r - .5) + 22. * (b.g - .5);
        vec3 wood = mix(vec3(.018,.036,.020), vec3(.044,.066,.028), b.b) * (.35 + .8 * b.r + .7 * s1.b * (.5 + s2.r));
        vec3 meadow = vec3(.080,.096,.036) * (.5 + .5 * b.g + .4 * s1.r);
        vec3 rock = mix(vec3(.13,.125,.125), vec3(.27,.25,.235), e.r) * (.42 + .6 * b.b + .5 * s1.g);
        vec3 c = mix(meadow, wood, smoothstep(2., 16., line));
        c = mix(c, rock, max(smoothstep(62., 96., line), smoothstep(.62, .42, slope) * smoothstep(25., 55., line)));
        c = mix(c, vec3(.80,.84,.90), smoothstep(98., 128., line) * smoothstep(.38, .60, slope));
        float light = max(0., dot(n, sun));
        vec3 lit = c * (light * vec3(1.34,1.22,1.02) + mix(vec3(.10,.12,.10), vec3(.24,.33,.46), n.y * .5 + .5));
        float dist = length(vP - cameraPosition);
        float air = 1. - exp(-dist * .00088 * mix(1.1, .72, smoothstep(0., 130., vP.y)));
        gl_FragColor = vec4(mix(lit, haze, air), 1.);
      }`,
    }),
  );
  range.userData.noBake = true;
  scene.add(range);
  return update;
}
