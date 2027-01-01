import '@fontsource/barlow/400.css';
import '@fontsource/barlow-condensed/500.css';
import '@fontsource/barlow-condensed/600.css';
import '@fontsource/barlow-condensed/700-italic.css';
import './style.css';
import { App } from './app';
import { need } from './ui/dom';

declare global {
  interface Window {
    /** Read-only probe used by the browser tests. */
    aeroTunnel?: Pick<App, 'inspect' | 'inspectTracers'>;
  }
}

const fatal = need('#fatal', HTMLElement);
try {
  const app = new App();
  window.aeroTunnel = app;
  app.start();
} catch (error) {
  console.error(error);
  fatal.hidden = false;
  fatal.textContent = error instanceof Error ? error.message : 'The tunnel could not start.';
}
