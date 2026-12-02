export type ArwesFrameVariant = 'kranox' | 'nefrex' | 'corners' | 'octagon';

/**
 * Lightweight zero-eval, zero-ResizeObserver architectural SVG sci-fi frame helper.
 * Renders crisp chamfered aerospace HUD brackets with vector-effect="non-scaling-stroke"
 * so there is zero runtime eval(), zero ResizeObserver thrash, and zero external library bloat.
 */
export function attachArwesFrame(
  host: HTMLElement,
  variant: ArwesFrameVariant = 'nefrex',
  options?: { strokeWidth?: number; cornerLength?: number; squareSize?: number }
): () => void {
  const sw = options?.strokeWidth ?? 1.5;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.classList.add('arwes-frame-svg', `arwes-frame-${variant}`);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('viewBox', '0 0 100 100');
  svg.setAttribute('preserveAspectRatio', 'none');

  let markup = '';
  if (variant === 'corners') {
    markup = `
      <polygon data-name="bg" points="0,0 100,0 100,100 0,100" />
      <path data-name="line" fill="none" vector-effect="non-scaling-stroke" stroke-width="${sw}"
        d="M0,18 L0,0 L12,0 M88,0 L100,0 L100,18 M100,82 L100,100 L88,100 M12,100 L0,100 L0,82" />
    `;
  } else if (variant === 'kranox' || variant === 'octagon') {
    markup = `
      <polygon data-name="bg" points="3,0 100,0 100,94 97,100 0,100 0,6" />
      <polygon data-name="line" fill="none" vector-effect="non-scaling-stroke" stroke-width="${sw}"
        points="3,0 100,0 100,94 97,100 0,100 0,6" />
      <path data-name="deco" d="M3,0 L16,0 L14,2 L3,2 Z M84,100 L97,100 L99,98 L86,98 Z" />
    `;
  } else {
    // nefrex
    markup = `
      <polygon data-name="bg" points="4,0 100,0 100,90 96,100 0,100 0,10" />
      <path data-name="line" fill="none" vector-effect="non-scaling-stroke" stroke-width="${sw}"
        d="M0,26 L0,10 L4,0 L28,0 M72,100 L96,100 L100,90 L100,74" />
      <polygon data-name="line" fill="none" vector-effect="non-scaling-stroke" stroke-width="1" stroke-opacity="0.32"
        points="4,0 100,0 100,90 96,100 0,100 0,10" />
    `;
  }

  svg.innerHTML = markup;
  host.classList.add('has-arwes-frame');
  host.insertBefore(svg, host.firstChild);

  return () => {
    svg.remove();
  };
}
