export const CONTENT_STYLES = `
  :host {
    --ink: #1b2430;
    --muted: #64707f;
    --paper: #ffffff;
    --canvas: #f7f8fa;
    --line: #e4e8ee;
    --line-strong: #cdd4de;
    --accent: #3b5bdb;
    --accent-soft: #eef1fd;
    --accent-strong: #2f49b8;
    --guide: #3b5bdb;
    --capture: #3b5bdb;
    --success: #12805c;
    --danger: #c0392f;
    --focus: #3b5bdb;
    --radius: 12px;
    --radius-sm: 8px;
    --shadow-panel: 0 1px 2px rgba(20, 30, 45, .08), 0 24px 48px -16px rgba(20, 30, 45, .28);
    --ease: cubic-bezier(.2, .7, .3, 1);
    color: var(--ink);
    font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    font-size: 15.5px;
    line-height: 1.5;
    -webkit-font-smoothing: antialiased;
  }

  *, *::before, *::after { box-sizing: border-box; }
  [hidden] { display: none !important; }

  button, input, textarea, summary { font: inherit; }
  button, summary { cursor: pointer; }

  button:focus-visible,
  input:focus-visible,
  textarea:focus-visible,
  summary:focus-visible,
  a:focus-visible,
  .panel-header:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }

  .selection-layer {
    position: fixed;
    inset: 0;
    cursor:
      url('data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="%23ffffff" stroke-width="1"><path d="M13.997 4a2 2 0 0 1 1.76 1.05l.486.9A2 2 0 0 0 18.003 7H20a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h1.997a2 2 0 0 0 1.759-1.048l.489-.904A2 2 0 0 1 10.004 4z" fill="%231a1a1a" stroke="%23ffffff" stroke-width="1"/><circle cx="12" cy="13" r="3" fill="%23ffffff" stroke="%231a1a1a" stroke-width="1"/></svg>') 16 16,
      crosshair;
    background-image:
      linear-gradient(rgba(59, 91, 219, 0.035) 1px, transparent 1px),
      linear-gradient(90deg, rgba(59, 91, 219, 0.035) 1px, transparent 1px);
    background-size: 16px 16px;
  }

  .selection-box {
    position: fixed;
    inset: 0 auto auto 0;
    border: 2px solid var(--guide);
    border-radius: 6px;
    background: transparent;
    /* Huge spread dims everything outside the box; the box interior stays clear. */
    box-shadow:
      0 0 0 1px rgba(255,255,255,.9),
      0 0 0 100vmax rgba(16, 22, 34, 0.5);
    pointer-events: none;
    transition: transform 90ms ease-out, width 90ms ease-out, height 90ms ease-out;
  }

  .selection-box[data-mode="freeform"] {
    border-style: dashed;
    /* Freeform tracks the pointer continuously, so no easing lag. */
    transition: none;
  }

  .capture-hint {
    position: fixed;
    left: 50%;
    bottom: 24px;
    transform: translateX(-50%);
    max-width: min(32rem, calc(100vw - 32px));
    padding: .7rem 1.15rem;
    border-radius: 999px;
    background: var(--ink);
    color: #fff;
    font-size: .82rem;
    font-weight: 500;
    text-align: center;
    box-shadow: 0 12px 32px -8px rgba(16, 22, 34, .5);
  }

  .help-anchor { position: relative; display: inline-flex; }

  .help-button {
    display: grid;
    place-items: center;
    width: 20px;
    height: 20px;
    border: 0;
    border-radius: 50%;
    font-size: .72rem;
    font-weight: 700;
    line-height: 1;
    background: var(--canvas);
    color: var(--muted);
    box-shadow: inset 0 0 0 1px var(--line-strong);
    transition: background .14s var(--ease), color .14s var(--ease), box-shadow .14s var(--ease);
  }

  .help-button:hover {
    background: var(--accent-soft);
    color: var(--accent);
    box-shadow: inset 0 0 0 1px var(--accent);
  }

  .help-tooltip {
    position: absolute;
    top: calc(100% + .4rem);
    right: 0;
    z-index: 2;
    width: max-content;
    max-width: 17rem;
    padding: .65rem .8rem;
    border-radius: var(--radius-sm);
    background: var(--ink);
    color: #fff;
    font-size: .77rem;
    font-weight: 450;
    line-height: 1.45;
    box-shadow: 0 12px 32px -8px rgba(16, 22, 34, .45);
    opacity: 0;
    transform: translateY(4px);
    transition: opacity 140ms var(--ease), transform 140ms var(--ease);
    pointer-events: none;
  }

  .help-tooltip-title { display: block; margin-bottom: .35rem; font-weight: 650; }
  .help-tooltip ul { margin: 0; padding-left: 1.05rem; display: grid; gap: .22rem; }

  .help-button:hover + .help-tooltip,
  .help-button:focus-visible + .help-tooltip {
    opacity: 1;
    transform: translateY(0);
  }

  .report-panel {
    position: fixed;
    width: min(400px, calc(100vw - 32px));
    max-height: calc(100vh - 32px);
    overflow: auto;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--paper);
    box-shadow: var(--shadow-panel);
  }

  .report-panel.is-minimized {
    visibility: hidden;
    pointer-events: none;
  }

  /* Signature: a single thin accent bar in the margin, like an annotation mark. */
  .panel-rail {
    height: 2px;
    background: var(--accent);
  }

  .panel-header {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    padding: 1.1rem 1.15rem .95rem;
    border-bottom: 1px solid var(--line);
    cursor: grab;
    user-select: none;
    touch-action: none;
  }

  .panel-header::before {
    content: "";
    position: absolute;
    left: 0;
    top: 1.15rem;
    bottom: .95rem;
    width: 3px;
    border-radius: 0 2px 2px 0;
    background: var(--accent);
  }

  .panel-header > div { padding-left: .7rem; }

  .panel-header:active { cursor: grabbing; }
  .eyebrow { margin: 0 0 .2rem; color: var(--muted); font-size: .66rem; font-weight: 700; letter-spacing: .16em; text-transform: uppercase; }
  h2 { margin: 0; font-size: 1.1rem; font-weight: 650; line-height: 1.3; letter-spacing: -.012em; }

  .icon-button {
    display: grid;
    place-items: center;
    min-width: 44px;
    min-height: 44px;
    border: 0;
    border-radius: 50%;
    background: transparent;
    color: var(--muted);
    font-size: 1.25rem;
    transition: background .14s var(--ease), color .14s var(--ease);
  }

  .icon-button:hover { background: var(--canvas); color: var(--ink); }
  .icon-button:active { background: var(--line); }

  .close-button {
    min-width: 32px;
    min-height: 32px;
    font-size: 1.15rem;
  }

  .report-form { display: grid; gap: 1.15rem; padding: 1.15rem; }

  .preview-frame { margin: 0; border: 1px solid var(--line); border-radius: var(--radius-sm); background: var(--canvas); overflow: hidden; }
  .preview-caption-row { display: flex; align-items: center; justify-content: space-between; gap: .5rem; padding: .5rem .65rem; border-bottom: 1px solid var(--line); }
  .capture-caption { color: var(--muted); font-size: .72rem; font-weight: 650; letter-spacing: .04em; text-transform: uppercase; }
  .preview-body { position: relative; }
  .preview-list { display: grid; gap: .5rem; padding: .5rem; }
  .preview-list[hidden] { display: none; }
  .preview-item { position: relative; border-radius: 6px; overflow: hidden; box-shadow: inset 0 0 0 1px rgba(20, 30, 45, .06); }
  .preview { display: block; width: 100%; max-height: 180px; object-fit: contain; background: repeating-conic-gradient(#eceef2 0 25%, #f6f7f9 0 50%) 50% / 16px 16px; }
  .preview-remove-button { position: absolute; top: .4rem; right: .4rem; width: 32px; height: 32px; padding: 0; display: grid; place-items: center; border: 1px solid var(--line-strong); border-radius: var(--radius-sm); background: rgba(255, 255, 255, .94); backdrop-filter: blur(4px); color: var(--danger); opacity: 0; transform: scale(.96); transition: opacity .14s var(--ease), transform .14s var(--ease), background .14s var(--ease); cursor: pointer; }
  .preview-remove-button svg { width: 17px; height: 17px; }
  .preview-remove-button:hover { background: #fff; transform: scale(1); }
  .preview-item:hover .preview-remove-button, .preview-remove-button:focus-visible { opacity: 1; transform: scale(1); }
  .capture-placeholder { display: grid; place-items: center; gap: .7rem; padding: 1.6rem 1rem; text-align: center; }
  .capture-placeholder p { margin: 0; color: var(--muted); font-size: .82rem; }
  .capture-start-button { min-height: 44px; padding: 0 1.15rem; border-radius: var(--radius-sm); font-weight: 650; }
  .add-capture-button { min-height: 40px; margin: 0 .5rem .5rem; padding: 0 1rem; border-radius: var(--radius-sm); font-weight: 600; }
  .add-capture-button[hidden] { display: none; }

  fieldset { min-width: 0; margin: 0; padding: 0; border: 0; }
  legend, label { color: var(--ink); font-size: .84rem; font-weight: 600; }
  .kind-options { display: grid; grid-template-columns: repeat(2, 1fr); gap: .45rem; margin-top: .55rem; }
  .kind-option { display: grid; place-items: center; min-height: 44px; padding: .35rem .6rem; border: 1px solid var(--line-strong); border-radius: var(--radius-sm); background: var(--paper); text-align: center; font-size: .8rem; font-weight: 500; line-height: 1.25; cursor: pointer; transition: border-color .14s var(--ease), background .14s var(--ease), color .14s var(--ease), box-shadow .14s var(--ease); }
  .kind-option:hover { border-color: var(--accent); background: var(--accent-soft); }
  .kind-option:has(input:checked) { border-color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent); background: var(--accent-soft); color: var(--accent-strong); font-weight: 650; }
  .kind-option input { position: absolute; width: 1px; height: 1px; clip-path: inset(50%); overflow: hidden; white-space: nowrap; }
  .kind-option:has(input:focus-visible) { outline: 2px solid var(--focus); outline-offset: 2px; }

  .field { display: grid; gap: .45rem; }
  .optional { color: var(--muted); font-size: .74rem; font-weight: 450; }
  textarea, input[type="text"] { width: 100%; min-height: 48px; padding: .7rem .8rem; border: 1px solid var(--line-strong); border-radius: var(--radius-sm); background: var(--paper); color: var(--ink); resize: vertical; transition: border-color .14s var(--ease), box-shadow .14s var(--ease); }
  textarea:hover, input[type="text"]:hover { border-color: #b6bfcb; }
  textarea:focus, input[type="text"]:focus { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); outline: none; }
  [aria-invalid="true"] { border: 2px solid var(--danger); background: #fdf3f2; }
  .field-error { display: none; margin: 0; color: var(--danger); font-size: .78rem; font-weight: 600; }
  textarea[aria-invalid="true"] + .field-error { display: block; }

  .repository-card { display: grid; grid-template-columns: auto 1fr auto; align-items: center; gap: .6rem; padding: .75rem .85rem; border: 1px solid var(--line); border-radius: var(--radius-sm); background: var(--canvas); font-size: .82rem; }
  .repository-card > span:first-child { color: var(--muted); font-size: .72rem; font-weight: 650; letter-spacing: .04em; text-transform: uppercase; }
  .repository-card strong { overflow: hidden; text-overflow: ellipsis; font-weight: 600; }
  .text-button, .retry-button { border: 0; padding: .35rem .1rem; background: transparent; color: var(--accent); font-weight: 600; text-decoration: none; border-bottom: 1px solid transparent; border-radius: 2px; transition: border-color .14s var(--ease), color .14s var(--ease); }
  .text-button:hover, .retry-button:hover { color: var(--accent-strong); border-bottom-color: currentColor; }

  .advanced-options { border-top: 1px solid var(--line); padding-top: .9rem; }
  .advanced-options summary { color: var(--muted); font-size: .83rem; font-weight: 600; transition: color .14s var(--ease); }
  .advanced-options summary:hover { color: var(--ink); }
  .advanced-field { margin-top: .8rem; }

  .status { min-height: 1.3rem; color: var(--muted); font-size: .8rem; }
  .error-banner { padding: .8rem .85rem; border: 1px solid #f0cfcb; border-left: 3px solid var(--danger); border-radius: var(--radius-sm); background: #fdf3f2; color: #86271d; font-size: .83rem; }
  .result { padding: .8rem .85rem; border: 1px solid #c7e6d8; border-left: 3px solid var(--success); border-radius: var(--radius-sm); background: #f0faf5; color: #0a5c42; font-size: .83rem; }
  .result p { margin: .5rem 0 0; }
  a { color: var(--accent); font-weight: 600; }

  .data-disclosure {
    margin: 0;
    padding: .75rem .85rem;
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
    background: var(--canvas);
    color: var(--muted);
    font-size: .74rem;
    line-height: 1.5;
  }

  .panel-actions { display: grid; grid-template-columns: 1fr 2fr; gap: .65rem; position: sticky; bottom: -1.15rem; padding: .85rem 0 0; background: linear-gradient(transparent, var(--paper) 20%); }
  .panel-actions button { min-height: 48px; border-radius: var(--radius-sm); font-weight: 650; transition: background .14s var(--ease), border-color .14s var(--ease), color .14s var(--ease), transform .1s var(--ease); }
  .panel-actions button:active { transform: translateY(1px); }
  .secondary-button { border: 1px solid var(--line-strong); background: var(--paper); color: var(--ink); }
  .secondary-button:hover { border-color: #b6bfcb; background: var(--canvas); }
  .primary-button { border: 1px solid var(--accent); background: var(--accent); color: #fff; }
  .primary-button:hover { background: var(--accent-strong); border-color: var(--accent-strong); }
  .primary-button:disabled { cursor: wait; opacity: .6; }

  @media (max-width: 480px) {
    .report-panel { width: calc(100vw - 16px); max-height: calc(100vh - 16px); }
  }

  @media (prefers-reduced-motion: reduce) {
    *, *::before, *::after { scroll-behavior: auto !important; transition-duration: .01ms !important; }
  }
`;
