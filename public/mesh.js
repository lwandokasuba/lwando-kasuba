// Animated mesh gradient behind the hero: domain-warped fbm on one WebGL canvas,
// sampled along a circle so it loops seamlessly, with a 4x4 Bayer dither against banding.
(function () {
  var hero = document.querySelector('.hero');
  var cv = document.querySelector('.mesh');
  if (!hero || !cv) return;

  var PALETTES = {
    noir: ['#08090b', '#2f3237', '#8b9099', '#f3f4f6'],
    mint: ['#f7f4e8', '#dcecd9', '#9ccfb2', '#5c9c85'],
    plum: ['#180814', '#48103e', '#95275f', '#e07a9c'],
    neon: ['#04060a', '#7dff4d', '#ff2f92', '#29e6ff']
  };
  var dark = matchMedia('(prefers-color-scheme: dark)');
  var still = matchMedia('(prefers-reduced-motion: reduce)');
  function stops() {
    var name = hero.dataset[dark.matches ? 'meshDark' : 'meshLight'] || (dark.matches ? 'noir' : 'mint');
    var hex = PALETTES[name] || PALETTES.mint;
    return hex.map(function (h) {
      var n = parseInt(h.slice(1), 16);
      return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255];
    });
  }

  var gl = cv.getContext('webgl', { antialias: false, alpha: false, premultipliedAlpha: false });
  if (!gl) { hero.classList.add('no-webgl'); return; }

  var vs = 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}';
  var fs = [
    'precision highp float;',
    'uniform vec2 u_res;uniform float u_t;uniform vec2 u_ptr;uniform vec3 c0,c1,c2,c3;',
    'float h(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}',
    'float vn(vec2 p){vec2 i=floor(p),f=fract(p);vec2 u=f*f*(3.-2.*f);',
    ' return mix(mix(h(i),h(i+vec2(1,0)),u.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),u.x),u.y);}',
    'float fbm(vec2 p){float v=0.,a=.5;for(int i=0;i<5;i++){v+=a*vn(p);p*=2.02;a*=.5;}return v;}',
    'float bayer(vec2 c){int x=int(mod(c.x,4.)),y=int(mod(c.y,4.));int i=x+y*4;float m=0.;',
    ' if(i==0)m=0.;else if(i==1)m=8.;else if(i==2)m=2.;else if(i==3)m=10.;',
    ' else if(i==4)m=12.;else if(i==5)m=4.;else if(i==6)m=14.;else if(i==7)m=6.;',
    ' else if(i==8)m=3.;else if(i==9)m=11.;else if(i==10)m=1.;else if(i==11)m=9.;',
    ' else if(i==12)m=15.;else if(i==13)m=7.;else if(i==14)m=13.;else m=5.;return m/16.-.5;}',
    'void main(){',
    ' vec2 p=gl_FragCoord.xy/u_res.y*1.6+u_ptr*.35;',
    ' vec2 orb=vec2(cos(u_t),sin(u_t))*.55;',
    ' vec2 q=vec2(fbm(p+orb),fbm(p+orb.yx+3.1));',
    ' vec2 r=vec2(fbm(p+2.*q+orb*1.3+1.7),fbm(p+2.*q-orb+9.2));',
    ' float f=fbm(p+1.8*r);',
    ' float g=clamp((f-.2)/.6,0.,1.);float s=length(q);',
    ' vec3 col=mix(c0,c1,smoothstep(0.,.45,g));',
    ' col=mix(col,c2,smoothstep(.35,.78,g));',
    ' col=mix(col,c3,smoothstep(.62,1.,g)*(.55+.45*s));',
    ' col+=bayer(gl_FragCoord.xy)*.016;',
    ' gl_FragColor=vec4(col,1.);}'
  ].join('\n');

  function sh(type, src) {
    var s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  }
  var pr = gl.createProgram();
  try {
    gl.attachShader(pr, sh(gl.VERTEX_SHADER, vs));
    gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr));
  } catch (e) { hero.classList.add('no-webgl'); return; }
  gl.useProgram(pr);

  // One full-screen triangle: no seam down the diagonal.
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  var loc = gl.getAttribLocation(pr, 'a');
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

  var U = {};
  ['u_res', 'u_t', 'u_ptr', 'c0', 'c1', 'c2', 'c3'].forEach(function (n) { U[n] = gl.getUniformLocation(pr, n); });
  function setPalette() { stops().forEach(function (c, i) { gl.uniform3fv(U['c' + i], c); }); }
  setPalette();

  function size() {
    var dpr = Math.min(devicePixelRatio || 1, 1.5);
    var w = Math.round(cv.clientWidth * dpr), h = Math.round(cv.clientHeight * dpr);
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; gl.viewport(0, 0, w, h); }
    gl.uniform2f(U.u_res, w, h);
  }

  var PERIOD = 40000; // ms for one full turn of the circle, then the frame repeats exactly
  var target = [0, 0], ptr = [0, 0], visible = true, raf = 0, t0 = performance.now();
  addEventListener('pointermove', function (e) {
    target = [e.clientX / innerWidth - .5, .5 - e.clientY / innerHeight];
  }, { passive: true });

  function draw(now) {
    size();
    ptr[0] += (target[0] - ptr[0]) * .04; ptr[1] += (target[1] - ptr[1]) * .04;
    gl.uniform2f(U.u_ptr, ptr[0], ptr[1]);
    gl.uniform1f(U.u_t, still.matches ? 0 : ((now - t0) % PERIOD) / PERIOD * 6.283185307);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  function loop(now) { draw(now); raf = visible && !document.hidden && !still.matches ? requestAnimationFrame(loop) : 0; }
  function start() { if (!raf) raf = requestAnimationFrame(loop); }

  new IntersectionObserver(function (es) { visible = es[0].isIntersecting; if (visible) start(); }).observe(hero);
  document.addEventListener('visibilitychange', start);
  addEventListener('resize', function () { draw(performance.now()); });
  dark.addEventListener('change', function () { setPalette(); draw(performance.now()); });
  still.addEventListener('change', start);
  start();
})();
