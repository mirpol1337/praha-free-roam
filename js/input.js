'use strict';

const Input = {
  keys: Object.create(null),
  pressed: Object.create(null),   // edge-triggered, cleared each frame
  mouse: { x: 0, y: 0, down: false, moved: false },

  init(canvas) {
    const norm = e => {
      let k = e.key;
      if (k === ' ') return 'space';
      if (k.length === 1) return k.toLowerCase();
      return k.toLowerCase();
    };
    addEventListener('keydown', e => {
      const k = norm(e);
      if (!this.keys[k]) this.pressed[k] = true;
      this.keys[k] = true;
      if (['space', 'tab', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', '/'].includes(k)) e.preventDefault();
    });
    addEventListener('keyup', e => { this.keys[norm(e)] = false; });
    addEventListener('blur', () => { this.keys = Object.create(null); });

    canvas.addEventListener('mousemove', e => {
      const r = canvas.getBoundingClientRect();
      this.mouse.x = e.clientX - r.left; this.mouse.y = e.clientY - r.top;
      this.mouse.moved = true;   // until then, aim follows the walking direction
    });
    canvas.addEventListener('mousedown', e => { if (e.button === 0) this.mouse.down = true; });
    addEventListener('mouseup', e => { if (e.button === 0) this.mouse.down = false; });
    canvas.addEventListener('contextmenu', e => e.preventDefault());
  },

  down(...ks) { return ks.some(k => this.keys[k]); },
  hit(...ks) { return ks.some(k => this.pressed[k]); },
  endFrame() { this.pressed = Object.create(null); },

  /** -1..1 steering / strafing axes shared by foot and car control. */
  axisX() { return (this.down('d', 'arrowright') ? 1 : 0) - (this.down('a', 'arrowleft') ? 1 : 0); },
  axisY() { return (this.down('s', 'arrowdown') ? 1 : 0) - (this.down('w', 'arrowup') ? 1 : 0); }
};
