import { hydrate } from 'preact';

import { Base } from './iso.js';

const app = document.getElementById('app') as HTMLElement;

hydrate(<Base />, app);
