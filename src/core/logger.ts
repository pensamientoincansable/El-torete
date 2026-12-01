type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const levelOrder: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
};

/** Logger pequeño configurable desde localStorage: bb85.log-level. */
class Logger {
  private configuredLevel: LogLevel = 'warn';

  constructor() {
    this.configureFromStorage();
  }

  configure(level: LogLevel): void {
    this.configuredLevel = level;
    try {
      localStorage.setItem('bb85.log-level', level);
    } catch {
      // El juego puede ejecutarse en navegación privada con almacenamiento limitado.
    }
  }

  configureFromStorage(): void {
    try {
      const stored = localStorage.getItem('bb85.log-level');
      if (stored && stored in levelOrder) this.configuredLevel = stored as LogLevel;
    } catch {
      this.configuredLevel = 'warn';
    }
  }

  debug(message: string, ...details: unknown[]): void {
    this.write('debug', message, details);
  }

  info(message: string, ...details: unknown[]): void {
    this.write('info', message, details);
  }

  warn(message: string, ...details: unknown[]): void {
    this.write('warn', message, details);
  }

  error(message: string, ...details: unknown[]): void {
    this.write('error', message, details);
  }

  private write(level: LogLevel, message: string, details: unknown[]): void {
    if (levelOrder[level] < levelOrder[this.configuredLevel]) return;
    const output = console[level] ?? console.log;
    output.call(console, `[Barrio Bajo:${level}] ${message}`, ...details);
  }
}

export const logger = new Logger();
