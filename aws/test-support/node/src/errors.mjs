// A function did something the recorder can't map onto the golden-file contract (or that the contract forbids).
// The recorder records each one and fails the invocation and the document, even when the function catches the error.
export class RecorderViolation extends Error {
  constructor(message) {
    super(message);
    this.name = "RecorderViolation";
  }
}
