import defineConfig from "vaderjs-native/config";

export default defineConfig({
  server: {
    port: 5000
  },

  app: {
    name: "Orbit",
    id: "com.app.orbit",
    description: "Daily todo app with focus built for all devices",
    version: { code: 1, name: "1.0.0" },
    // Add your icon path here (relative to project root):
    icon: "./logo.png"
  },

  platforms: {
    web: {
      title: "Orbit",
      themeColor: "#111827"
    },
    linux: {
      buildProfile: "Debug",
      pkgConfigPackages: ["gtk+-3.0"]
    },
    macos: {
      remote: {
        host: "127.0.0.1",
        username: "malik",
        password: process.env.VADER_IOS_PASSWORD,
        port: 2222,
        remoteDirectory: "~/VaderBuild",
      },
      // Remove `icon` from here — it belongs in `app`
    }
  },

  plugins: []
});