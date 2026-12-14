import { useState } from "react";
import { useNavigate } from "react-router";
import { Lock, Mail } from "lucide-react";
import { api } from "./api.js";
import { useSubscription } from "../modules/subscription/index.jsx";

export function Login() {
  const navigate = useNavigate();
  const { setUserRole } = useSubscription();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const handleLogin = async (e) => {
    e.preventDefault();
    setError("");
    setLoading(true);

    try {
      const response = await api.post("/auth/login", {
        email: email.trim().toLowerCase(),
        password: password.trim(),
      });

      if (response.success) {
        localStorage.setItem("pos_token", response.token);
        localStorage.setItem("pos_user", JSON.stringify(response.user));

        if (response.user.role === "Admin") {
          setUserRole("admin");
          navigate("/admin");
        } else if (response.user.role === "Creador") {
          setUserRole("creator");
          navigate("/creator");
        } else {
          setUserRole("employee");
          navigate("/employee");
        }
      }
    } catch (err) {
      setError(err.message || "Error al iniciar sesión");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login-page">
      <div className="login-card">
        <div className="login-brand">
          <span className="login-original-logo" role="img" aria-label="Re Bueno" />
          <div className="login-brand-caption">
            <span className="brand-eyebrow">SISTEMA DE GESTIÓN</span>
            <p>Todo listo para un<br />buen día de trabajo.</p>
          </div>
          <span className="login-brand-footer">RE BUENO · CADA DÍA</span>
        </div>
        <div className="login-form-panel">
          <div className="mb-8">
            <span className="brand-eyebrow">BIENVENIDO A RE BUENO</span>
            <h2 className="text-3xl font-bold mt-3 mb-2">Bienvenido</h2>
            <p className="text-gray-500 text-sm">Ingresa a tu cuenta para continuar</p>
          </div>
          {error && (
            <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-lg text-red-800 text-sm">
              {error}
            </div>
          )}

          <form onSubmit={handleLogin} className="space-y-6">
            <div>
              <label htmlFor="login-email" className="block text-sm font-medium text-gray-700 mb-2">Correo Electrónico</label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                  <Mail className="h-5 w-5 text-gray-400" />
                </div>
                <input
                  id="login-email"
                  type="email"
                  required
                  placeholder="ejemplo@correo.com"
                  className="block w-full pl-10 pr-3 py-3 border border-gray-200 rounded-lg focus:ring-2 focus:ring-brand-1 focus:border-transparent transition-colors"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
            </div>

            <div>
              <label htmlFor="login-password" className="block text-sm font-medium text-gray-700 mb-2">Contraseña</label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                  <Lock className="h-5 w-5 text-gray-400" />
                </div>
                <input
                  id="login-password"
                  type="password"
                  required
                  placeholder="••••••••"
                  className="block w-full pl-10 pr-3 py-3 border border-gray-200 rounded-lg focus:ring-2 focus:ring-brand-1 focus:border-transparent transition-colors"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full bg-brand-1 text-white font-semibold py-3 px-4 rounded-lg hover:bg-brand-1-dark focus:outline-none focus:ring-2 focus:ring-brand-1 focus:ring-offset-2 transition-colors disabled:opacity-60"
            >
              {loading ? "Ingresando..." : "Iniciar Sesión"}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
