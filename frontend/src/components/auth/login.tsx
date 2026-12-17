"use client";

import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { setAuthToken } from "@/lib/utils/auth";
import { getApiBaseUrl } from "@/lib/utils/api-base";
import { LegalDisclaimer } from "@/components/legal-disclaimer";
import { AuthStatus } from "./auth-status";
import { LoginForm } from "./login-form";
import { LoginPromo } from "./login-promo";

export default function LogIn() {
  const [showPassword, setShowPassword] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const handleLogin = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setIsLoading(true);
    setError(null);
    setSuccess(null);

    try {
      const response = await fetch(`${getApiBaseUrl()}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, pass: password }),
      });
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Something went wrong");
      }

      setAuthToken(data.token);
      setSuccess("Login successful. Redirecting...");
      // A full navigation makes sure the new cookie and middleware are
      // applied before the dashboard renders. Client-side navigation here
      // could race the cookie write and produce an RSC "Connection closed."
      setTimeout(() => window.location.assign("/dashboard"), 600);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-black text-white md:flex-row">
      <div className="flex min-h-screen w-full flex-col justify-center p-8 md:h-screen md:w-1/2 md:px-20">
        <div className="mb-10 flex items-center justify-between">
          <Link href="/" className="flex items-center gap-1">
            <Image src="/nexus.png" alt="Nexus Logo" width={30} height={30} className="mr-1" />
            <span className="text-[20px] font-bold">Nexus</span>
          </Link>
          <Link href="/signup" className="text-[16px] text-blue-500 hover:text-blue-700">
            Create account
          </Link>
        </div>

        <Card className="border-0 bg-transparent shadow-none">
          <CardHeader className="px-0">
            <CardTitle className="text-3xl font-bold text-white">Log In</CardTitle>
            <CardDescription className="text-slate-400">Enter your credentials to access your account</CardDescription>
          </CardHeader>
          <CardContent className="space-y-6 px-0">
            <AuthStatus error={error} success={success} />
            <LoginForm
              email={email}
              password={password}
              showPassword={showPassword}
              isLoading={isLoading}
              onEmailChange={setEmail}
              onPasswordChange={setPassword}
              onTogglePassword={() => setShowPassword((visible) => !visible)}
              onSubmit={handleLogin}
            />
          </CardContent>
        </Card>
        <LegalDisclaimer className="mt-6 text-center" />
      </div>

      <LoginPromo />
    </div>
  );
}
