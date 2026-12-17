
import * as Vader from "vaderjs-native";
import { createRouter } from "vaderjs-native/router";
import Main from "../app/index";

export const router = createRouter({
  routes: [
    {
      path: "/",
      component: Main,
    },
  ],

  fallback: function NotFound() {
    return <div style={{
      padding: "40px",
      textAlign: "center",
      fontFamily: "sans-serif"
    }}>
      404 - Page Not Found
    </div>;
  },
});
