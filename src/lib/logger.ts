export interface Logger {
  debug(message: string, meta?: Record<string, unknown>): void;
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
}

class ConsoleLogger implements Logger {
  private format(level: string, message: string, meta?: Record<string, unknown>): string {
    const metaSuffix = meta ? " " + JSON.stringify(meta) : "";
    return `[${level}] ${message}${metaSuffix}`;
  }

  debug(message: string, meta?: Record<string, unknown>): void {
    console.debug(this.format("DEBUG", message, meta));
  }

  info(message: string, meta?: Record<string, unknown>): void {
    console.info(this.format("INFO", message, meta));
  }

  warn(message: string, meta?: Record<string, unknown>): void {
    console.warn(this.format("WARN", message, meta));
  }

  error(message: string, meta?: Record<string, unknown>): void {
    console.error(this.format("ERROR", message, meta));
  }
}

export const logger: Logger = new ConsoleLogger();
