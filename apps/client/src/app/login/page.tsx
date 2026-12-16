"use client";

import React, { useState } from "react";
import Image from "next/image";
import {
  Card,
  CardHeader,
  CardTitle,
  CardContent,
  Input,
  Button,
  NoticeBanner,
  Badge,
} from "@gabinete360/ui";
import {
  signInWithPassword,
  signInWithOtp,
  requestPasswordReset,
} from "../../lib/auth/actions";
import { ShieldCheck, Mail, Lock, ArrowRight, Sparkles, Building2 } from "lucide-react";

export default function LoginPage() {
  const [authMode, setAuthMode] = useState<"password" | "magic_link" | "reset">("password");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [redirectedFrom, setRedirectedFrom] = useState<string>("/");
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  React.useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const nextTarget = params.get("redirectedFrom");
    if (nextTarget && nextTarget.startsWith("/") && !nextTarget.startsWith("//") && !nextTarget.startsWith("/login")) {
      setRedirectedFrom(nextTarget);
    }
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      if (authMode === "password") {
        const formData = new FormData();
        formData.append("email", email);
        formData.append("password", password);
        formData.append("redirectedFrom", redirectedFrom);
        const res = await signInWithPassword(formData);
        if (res && res.success) {
          window.location.assign(res.redirectTo || redirectedFrom || "/");
          return;
        }
        if (res && !res.success) {
          setErrorMsg(res.error || "Falha na autenticação.");
        }
      } else if (authMode === "reset") {
        const res = await requestPasswordReset(email);
        if (res && res.success) {
          setSuccessMsg(
            res.message || "Se o e-mail estiver cadastrado, enviaremos as instruções."
          );
        } else {
          setErrorMsg(res?.error || "Falha ao solicitar redefinição de senha.");
        }
      } else {
        const res = await signInWithOtp(email, redirectedFrom);
        if (res && res.success) {
          setSuccessMsg(res.message || "Link de acesso enviado com sucesso.");
        } else if (res && !res.success) {
          setErrorMsg(res.error || "Falha ao enviar link.");
        }
      }
    } catch (err: unknown) {
      if (err instanceof Error && err.message.includes("NEXT_REDIRECT")) {
        // Redirection initiated by server action
        return;
      }
      setErrorMsg("Ocorreu um erro ao processar seu acesso.");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="relative min-h-screen flex flex-col items-center justify-center bg-paper p-4">

      <div className="w-full max-w-md space-y-6">
        {/* Institutional Header com Logomarca Oficial */}
        <div className="text-center space-y-3">
          <div className="flex justify-center">
            <Image
              src="/icon.svg"
              alt="Gabinete Digital 360°"
              width={64}
              height={64}
              priority
              className="h-16 w-16 rounded-2xl shadow-md object-contain"
            />
          </div>
          <div>
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-mint/50 border border-green/20">
              <span className="text-[11px] font-extrabold text-green uppercase tracking-wider">
                Gabinete Digital 360°
              </span>
            </div>
            <h1 className="mt-2 font-heading text-2xl md:text-3xl font-extrabold text-ink tracking-tight">
              Acesso ao Mandato
            </h1>
            <p className="text-xs text-muted max-w-xs mx-auto mt-1">
              Plataforma de gestão integrada para parlamentares e equipes de gabinete credenciadas.
            </p>
          </div>
        </div>

        {/* Login Card */}
        <Card className="shadow-card border-line">
          <CardHeader className="pb-4">
            <div className="flex items-center justify-between">
              <CardTitle className="text-base font-bold text-ink">
                Autenticação de Gabinete
              </CardTitle>
              <Badge variant="blue">
                Segurança RLS
              </Badge>
            </div>
          </CardHeader>

          <CardContent className="space-y-4">
            {/* Auth Mode Toggle */}
            <div className="grid grid-cols-2 p-1 rounded-lg bg-paper border border-line text-xs font-semibold">
              <button
                type="button"
                onClick={() => {
                  setAuthMode("password");
                  setErrorMsg(null);
                  setSuccessMsg(null);
                }}
                className={`py-1.5 rounded-md transition-all ${
                  authMode === "password"
                    ? "bg-card text-ink shadow-sm font-bold"
                    : "text-muted hover:text-ink"
                }`}
              >
                Senha Institucional
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthMode("magic_link");
                  setErrorMsg(null);
                  setSuccessMsg(null);
                }}
                className={`py-1.5 rounded-md transition-all ${
                  authMode === "magic_link"
                    ? "bg-card text-ink shadow-sm font-bold"
                    : "text-muted hover:text-ink"
                }`}
              >
                Link sem Senha (OTP)
              </button>
            </div>

            {errorMsg && (
              <NoticeBanner
                variant="warning"
                className="border-red/30 bg-red/5 text-red text-xs py-2"
              >
                {errorMsg}
              </NoticeBanner>
            )}

            {successMsg && (
              <NoticeBanner
                variant="institutional"
                className="border-green/30 bg-green/5 text-green text-xs py-2"
              >
                {successMsg}
              </NoticeBanner>
            )}

            <form onSubmit={handleSubmit} className="space-y-3.5">
              <div className="space-y-1">
                <label className="text-xs font-bold text-ink flex items-center gap-1.5">
                  <Mail className="h-3.5 w-3.5 text-muted" />
                  E-mail institucional
                </label>
                <Input
                  type="email"
                  required
                  placeholder="exemplo@camara.mg.leg.br"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full text-xs"
                />
              </div>

              {authMode === "password" && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold text-ink flex items-center gap-1.5">
                      <Lock className="h-3.5 w-3.5 text-muted" />
                      Senha de acesso
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setAuthMode("reset");
                        setErrorMsg(null);
                        setSuccessMsg(null);
                      }}
                      className="text-[11px] font-semibold text-green hover:underline"
                    >
                      Esqueci minha senha
                    </button>
                  </div>
                  <Input
                    type="password"
                    required
                    placeholder="••••••••"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full text-xs"
                  />
                </div>
              )}

              {authMode === "reset" && (
                <div className="rounded border border-line bg-paper p-2.5 text-[11px] text-muted space-y-1.5">
                  <p>
                    Informe seu e-mail institucional acima para receber o link seguro de
                    redefinição de senha.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode("password");
                      setErrorMsg(null);
                      setSuccessMsg(null);
                    }}
                    className="font-semibold text-green hover:underline"
                  >
                    Voltar para login com senha
                  </button>
                </div>
              )}

              <Button
                type="submit"
                variant="primary"
                disabled={isLoading}
                className="w-full font-bold gap-2 mt-2"
              >
                {isLoading ? (
                  <span>Autenticando...</span>
                ) : (
                  <>
                    <span>
                      {authMode === "password"
                        ? "Acessar Gabinete"
                        : authMode === "reset"
                        ? "Enviar Link de Redefinição"
                        : "Enviar Link de Acesso"}
                    </span>
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </Button>
            </form>
          </CardContent>
        </Card>

        {/* Security Footer Notice */}
        <div className="text-center space-y-1">
          <p className="text-[11px] text-muted flex items-center justify-center gap-1">
            <ShieldCheck className="h-3.5 w-3.5 text-green" />
            Isolamento de dados multi-tenant garantido por RLS e chaves compostas.
          </p>
          <div className="text-[10px] text-muted">
            DM IA Studio · Gabinete Digital 360°
          </div>
        </div>
      </div>
    </div>
  );
}
