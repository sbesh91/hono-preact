export interface Layer {
  name: string;
  label: string;
}

/** The choices the CLI offers, read from the template folders. */
export interface Layers {
  adapters: Layer[];
  features: Layer[];
}

export function listLayers(dir: string): Layer[];
