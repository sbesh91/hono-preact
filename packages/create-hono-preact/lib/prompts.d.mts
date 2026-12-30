export interface PromptOption {
  value: string;
  label: string;
}

export interface PromptAdapter {
  text(opts: {
    message: string;
    placeholder?: string;
    validate?: (value: string) => string | undefined;
  }): Promise<string>;
  select(opts: {
    message: string;
    options: PromptOption[];
    initialValue?: string;
  }): Promise<string>;
  /** Selecting nothing is a valid answer. */
  multiselect(opts: {
    message: string;
    options: PromptOption[];
  }): Promise<string[]>;
  confirm(opts: { message: string; initialValue?: boolean }): Promise<boolean>;
  intro(message: string): void;
  outro(message: string): void;
  cancel(message: string): void;
  note(message: string, title?: string): void;
  spinner(): {
    start(message: string): void;
    stop(message: string, code?: number): void;
  };
}

export const clackPrompts: PromptAdapter;
export const brandBanner: string;
