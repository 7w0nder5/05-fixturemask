export class FixtureMaskError extends Error {
  constructor(code, message, exitCode = 2) {
    super(message);
    this.name = "FixtureMaskError";
    this.code = code;
    this.exitCode = exitCode;
  }
}
