// Checkout form validation: complex, but rarely changed.
export function validate(form: Record<string, string>): string[] {
  const errors: string[] = [];
  for (const [key, value] of Object.entries(form)) {
    if (!value) {
      errors.push(`${key} is required`);
    } else {
      if (key === "email") {
        if (!value.includes("@")) {
          errors.push("email is invalid");
        }
      }
    }
  }
  return errors;
}
// copy tweak
