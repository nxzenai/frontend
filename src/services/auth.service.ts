import api from "@/lib/studioApi";
import { clearIndustrialSignedOut, revokeIndustrialSession } from "@/lib/industrialSuite";
import {
  LoginRequest,
  RegisterRequest,
  LoginResponse,
  MeResponse,
} from "@/types/auth";

class AuthService {
  async login(payload: LoginRequest) {
    // A new NxZenAI sign-in never inherits an Industrial session left by a previous account.
    await revokeIndustrialSession();
    clearIndustrialSignedOut();

    const response = await api.post<LoginResponse>(
      "/auth/login",
      payload
    );

    localStorage.setItem(
      "token",
      response.data.data.access_token
    );
    // Bind the greeting to this login, so refreshes preserve it and old tokens
    // or a different account cannot inherit it.
    if (response.data.data.is_first_login === true) {
      localStorage.setItem("first_login_token", response.data.data.access_token);
    } else {
      localStorage.removeItem("first_login_token");
    }

    return response.data;
  }

  async register(payload: RegisterRequest) {
    const response = await api.post(
      "/auth/register",
      payload
    );

    return response.data;
  }

  async me() {
    const response =
      await api.get<MeResponse>("/auth/me");

    return {
      ...response.data.data,
      is_first_login: !!this.getToken() &&
        localStorage.getItem("first_login_token") === this.getToken(),
    };
  }

  /** Sign out; `returnTo` (a same-site path, e.g. an invitation page) replaces the default /login. */
  logout(returnTo?: string) {
    const destination = returnTo && returnTo.startsWith("/") && !returnTo.startsWith("//") && !returnTo.includes("\\") ? returnTo : "/login";
    // One identity: signing out of NxZenAI also ends the Industrial Suite session.
    void Promise.allSettled([revokeIndustrialSession(), api.post("/auth/logout")]).finally(() => {
      localStorage.removeItem("token");
      localStorage.removeItem("first_login_token");
      window.location.href = destination;
    });
  }

  getToken() {
    return localStorage.getItem("token");
  }

  isAuthenticated() {
    return !!localStorage.getItem("token");
  }
}

export default new AuthService();
