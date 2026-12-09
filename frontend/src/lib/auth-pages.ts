export const authPages = {
  login: { title: "Welcome back", summary: "Sign in to CipherChat.", action: "Sign in" },
  register: { title: "Create your account", summary: "Set up your CipherChat profile.", action: "Create account" },
  "forgot-password": { title: "Forgot your password?", summary: "Enter the email address associated with your account.", action: "Send recovery link" },
  "reset-password": { title: "Reset your password", summary: "Choose a new password for your account.", action: "Reset password" },
} as const;

export type AuthMode = keyof typeof authPages;
