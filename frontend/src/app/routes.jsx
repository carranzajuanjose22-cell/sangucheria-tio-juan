import { lazy, Suspense } from "react";
import { createBrowserRouter, Navigate, Outlet, useLocation } from "react-router";
import { AdminLayout } from "./components/AdminLayout.jsx";
import { EmployeeLayout } from "./components/EmployeeLayout.jsx";
import { Login } from "./pages/Login.jsx";
import { SubscriptionOverlay } from "./modules/subscription/index.jsx";
import { useSubscription } from "./modules/subscription/index.jsx";

const CreatorDashboard = lazy(async () => ({ default: (await import("./modules/subscription/CreatorDashboard.jsx")).CreatorDashboard }));

function isTokenExpired(token) {
  try {
    const payload = JSON.parse(atob(token.split(".")[1]));
    return payload.exp * 1000 < Date.now();
  } catch {
    return true;
  }
}

function clearSession() {
  localStorage.removeItem("pos_token");
  localStorage.removeItem("pos_user");
  localStorage.removeItem("userRole");
}

function RequireAuth({ children, adminOnly = false }) {
  const token = localStorage.getItem("pos_token");
  const userRaw = localStorage.getItem("pos_user");

  if (!token || !userRaw || isTokenExpired(token)) {
    clearSession();
    return <Navigate to="/" replace />;
  }

  if (adminOnly) {
    const user = JSON.parse(userRaw);
    if (user.role !== "Admin") {
      return <Navigate to="/employee" replace />;
    }
  }

  return children;
}

function RequireCreator({ children }) {
  const token = localStorage.getItem("pos_token");
  const userRaw = localStorage.getItem("pos_user");

  if (!token || !userRaw || isTokenExpired(token)) {
    clearSession();
    return <Navigate to="/" replace />;
  }

  const user = JSON.parse(userRaw);
  if (user.role !== "Creador") {
    return <Navigate to="/" replace />;
  }

  return children;
}

function RootLayout() {
  const { isLoading, error, hasStatus, isExpired, userRole } = useSubscription();
  const location = useLocation();
  const blocked = location.pathname !== "/" && (isLoading || (error && !hasStatus) || (isExpired && userRole !== "creator"));
  return (
    <>
      <SubscriptionOverlay />
      {!blocked && <Outlet />}
    </>
  );
}

export const router = createBrowserRouter([
  {
    element: <RootLayout />,
    children: [
      {
        path: "/",
        Component: Login,
      },
      {
        path: "/creator",
        element: (
          <RequireCreator>
            <Suspense fallback={<p role="status">Cargando...</p>}>
              <CreatorDashboard />
            </Suspense>
          </RequireCreator>
        ),
      },
      {
        path: "/admin",
        element: (
          <RequireAuth adminOnly>
            <AdminLayout />
          </RequireAuth>
        ),
        children: [
          { index: true, lazy: async () => ({ Component: (await import("./pages/Dashboard.jsx")).Dashboard }) },
          { path: "pos", lazy: async () => ({ Component: (await import("./pages/EmployeePos.jsx")).EmployeePos }) },
          { path: "registers", lazy: async () => ({ Component: (await import("./pages/Registers.jsx")).Registers }) },
          { path: "statistics", lazy: async () => ({ Component: (await import("./pages/Statistics.jsx")).Statistics }) },
          { path: "attendance", lazy: async () => ({ Component: (await import("./pages/AttendanceAdmin.jsx")).AttendanceAdmin }) },
          { path: "my-attendance", lazy: async () => ({ Component: (await import("./pages/EmployeeAttendance.jsx")).EmployeeAttendance }) },
          { path: "users", lazy: async () => ({ Component: (await import("./pages/Users.jsx")).Users }) },
          { path: "settings", lazy: async () => ({ Component: (await import("./pages/Settings.jsx")).Settings }) },
        ],
      },
      {
        path: "/employee",
        element: (
          <RequireAuth>
            <EmployeeLayout />
          </RequireAuth>
        ),
        children: [
          { index: true, lazy: async () => ({ Component: (await import("./pages/EmployeePos.jsx")).EmployeePos }) },
          { path: "sales", lazy: async () => ({ Component: (await import("./pages/EmployeeSales.jsx")).EmployeeSales }) },
          { path: "attendance", lazy: async () => ({ Component: (await import("./pages/EmployeeAttendance.jsx")).EmployeeAttendance }) },
        ],
      },
      {
        path: "*",
        element: <Navigate to="/" replace />,
      },
    ],
  },
]);
