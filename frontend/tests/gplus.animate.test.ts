// The runner of declared effects, transitions and states (SPEC.3 3.2.17).
import { applyEffects, keyframes, startOf, styleOf, targets } from '../packages/model-view/src/gplus/animate';

describe('GMCP+ animation', () => {
  it('sets only the animatable properties, with colours it accepts', () => {
    expect(styleOf({ x: 4, y: 2, scale: 2, opacity: 3, fill: '#f90', position: 'fixed', zIndex: 9 })).toEqual({
      transform: 'translate(4px, 2px) scale(2, 2)',
      opacity: 1,
      backgroundColor: '#f90',
    });
    expect(styleOf({ fill: 'url(http://x)', glow: 'expression(1)' })).toEqual({});
  });

  it('follows the easing from a value to a value, and after chains', () => {
    const k = keyframes({ opacity: 0 }, {}, 'linear');
    expect(k[0]).toMatchObject({ opacity: 0, offset: 0 });
    expect(k[k.length - 1]).toMatchObject({ opacity: 1, offset: 1 });
    const all = [
      { ref: 'a', id: 'first', ms: 100, delay: 10 },
      { ref: 'b', id: 'second', after: 'first', ms: 50, delay: 5 },
      { ref: 'c', id: 'loop', after: 'loop' },
    ];
    expect(startOf(all[1]!, all)).toBe(115);
    expect(startOf(all[2]!, all)).toBeLessThan(1000);
  });

  it('marks only elements of its own screen while an effect holds', () => {
    document.body.innerHTML =
      '<div data-gp-screen="main"><i data-node="main/hp"></i><div data-gp-screen="side"><i data-node="main/hp"></i></div></div>';
    const root = document.querySelector<HTMLElement>('[data-gp-screen="main"]')!;
    expect(targets(root, 'main/', 'hp')).toHaveLength(1);
    expect(targets(root, 'main/', '"],body,[x="')).toHaveLength(0);
    const el = targets(root, 'main/', 'hp')[0]!;
    applyEffects(root, 'main/', [{ ref: 'hp', effect: 'pulse', period: 500 }, { ref: 'hp', effect: 'hologram' }]);
    expect(el.className).toBe('gp-fx-pulse');
    applyEffects(root, 'main/', []);
    expect(el.className).toBe('');
  });
});
