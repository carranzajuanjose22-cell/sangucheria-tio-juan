import { createBrowserRouter, Navigate, Outlet, useLocation } from "react-router";
import { AdminLayout } from "./components/AdminLayout.jsx";
import { EmployeeLayout } from "./components/EmployeeLayout.jsx";
import { Dashboard } from "./pages/Dashboard.jsx";
import { Settings } from "./pages/Settings.jsx";
import { Users } from "./pages/Users.jsx";
import { Login } from "./pages/Login.jsx";
import { MenuAdmin } from "./pages/MenuAdmin.jsx";
import { EmployeePos } from "./pages/EmployeePos.jsx";
import { EmployeeSales } from "./pages/EmployeeSales.jsx";
import { Registers } from "./pages/Registers.jsx";
import { Statistics } from "./pages/Statistics.jsx";
import { EmployeeAttendance } from "./pages/EmployeeAttendance.jsx";
import { AttendanceAdmin } from "./pages/AttendanceAdmin.jsx";
import { SubscriptionOverlay } from "./modules/subscription/index.jsx";
import { CreatorDashboard } from "./modules/subscription/index.jsx";
import { useSubscription } from "./modules/subscription/index.jsx";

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
            <CreatorDashboard />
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
          { index: true, Component: Dashboard },
          { path: "pos", Component: EmployeePos },
          { path: "registers", Component: Registers },
          { path: "statistics", Component: Statistics },
          { path: "attendance", Component: AttendanceAdmin },
          { path: "my-attendance", Component: EmployeeAttendance },
          { path: "users", Component: Users },
          { path: "settings", Component: Settings },
          { path: "menu", Component: MenuAdmin },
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
          { index: true, Component: EmployeePos },
          { path: "sales", Component: EmployeeSales },
          { path: "attendance", Component: EmployeeAttendance },
        ],
      },
      {
        path: "*",
        element: <Navigate to="/" replace />,
      },
    ],
  },
]);
