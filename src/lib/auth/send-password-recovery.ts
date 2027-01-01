export async function sendPasswordRecoveryEmail(email: string) {
  const response = await fetch("/api/auth/forgot-password", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, verification_type: "email" }),
  });
  const result = await response.json();
  if (!response.ok || result.fallback || !result.success) {
    throw new Error(result.error || result.message || "Unable to send password reset email.");
  }
}
