import * as THREE from '../vendor/three.module.js';

export function skyline(scene) {
  const pixels = new Uint8Array(128 * 128);
  let seed = 731;
  for (let i = 0; i < pixels.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    pixels[i] = seed >>> 24;
  }
  const noise = new THREE.DataTexture(pixels, 128, 128, THREE.RedFormat);
  noise.wrapS = noise.wrapT = THREE.RepeatWrapping;
  noise.minFilter = noise.magFilter = THREE.LinearFilter;
  noise.needsUpdate = true;
  const time = { value: 0 };
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(1000, 32, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: { cloud: { value: noise }, time },
      vertexShader:
        'varying vec3 dir; void main(){dir=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: `varying vec3 dir;
    uniform sampler2D cloud;
    uniform float time;
    void main(){
      vec3 d=normalize(dir);
      float h=max(d.y,0.);
      vec3 c=mix(vec3(.96,.94,.87),vec3(.51,.78,.94),smoothstep(.01,.36,h));
      c=mix(c,vec3(.13,.42,.74),smoothstep(.25,1.,h));
      vec2 p=d.xz/(h+.08)*.044+vec2(time*.00036,0.);
      float n=texture2D(cloud,p).r*.52+texture2D(cloud,p*2.07).r*.26+
              texture2D(cloud,p*4.23).r*.14+texture2D(cloud,p*8.39).r*.08;
      c=mix(c,mix(vec3(.84,.89,.95),vec3(1.),smoothstep(.54,.74,n)),smoothstep(.51,.71,n)*smoothstep(.08,.35,h));
      float s=max(0.,dot(d,normalize(vec3(60.,120.,40.))));
      c+=vec3(1.,.91,.69)*(.27*pow(s,14.)+.46*pow(s,220.)+smoothstep(.9993,.9996,s));
      gl_FragColor=vec4(c,1.);
    }`,
    }),
  );
  sky.renderOrder = -1;
  scene.add(sky);
  // Three continuous ridgelines outside the flight boundary.
  for (let layer = 0; layer < 3; layer++) {
    const points = [],
      colors = [],
      indices = [],
      N = 320;
    for (let j = 0; j <= 9; j++) {
      for (let i = 0; i < N; i++) {
        const a = (i * Math.PI * 2) / N,
          t = j / 9,
          b = a + layer * 4 + t * 0.065;
        const r = 214 + layer * 79 + t * (88 + layer * 43) + 10 * Math.sin(b * 9);
        const peak =
          (27 + layer * 38) *
          (1 +
            0.24 * Math.sin(6 * b) +
            0.19 * Math.cos(13 * b) +
            0.09 * Math.sin(31 * b) +
            0.055 * Math.cos(76 * b));
        const y = t * peak - 5 + Math.sin(41 * a + j) * t * 4;
        points.push(r * Math.cos(a), y, r * Math.sin(a));
        const color = new THREE.Color(['#416d63', '#68889a', '#91a7c0'][layer]);
        color.lerp(
          new THREE.Color('#f9fbff'),
          THREE.MathUtils.smoothstep(y + 10 * Math.sin(a * 45), 79, 105),
        );
        colors.push(...color.toArray());
        const k = j * N + i,
          l = j * N + ((i + 1) % N);
        if (j) indices.push(k - N, l - N, k, l - N, l, k);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.setIndex(indices);
    scene.add(
      new THREE.Mesh(
        geo,
        new THREE.MeshLambertMaterial({
          vertexColors: true,
          flatShading: true,
          side: THREE.DoubleSide,
          fog: false,
          emissive: ['#203843', '#455970', '#64798d'][layer],
        }),
      ),
    );
  }
  return (dt, t, cam) => {
    sky.position.copy(cam.position);
    time.value += dt;
  };
}

export function pineGeometry() {
  const points = [];
  for (let j = 0; j < 4; j++) {
    const y = -0.5 + j * 0.18,
      r = 1 - j * 0.22;
    const edge = (i) => [
      Math.cos((i * Math.PI) / 5 + j) * r,
      y + 0.028 * (i % 2),
      Math.sin((i * Math.PI) / 5 + j) * r,
    ];
    for (let i = 0; i < 10; i++) points.push(...edge(i), 0, y + 0.46, 0, ...edge(i + 1));
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  geo.computeVertexNormals();
  return geo;
}
