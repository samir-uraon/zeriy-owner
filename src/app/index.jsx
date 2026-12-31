
import * as Location from "expo-location";
import React, {
  useState,
  useRef,
  useCallback,
  useEffect,
} from "react";

import {
  StyleSheet,
  View,
  ActivityIndicator,
  StatusBar,
  Image,
  Text,
  Animated,
  BackHandler,
  Alert,
  Pressable,
} from "react-native";

import { WebView } from "react-native-webview";
import { SafeAreaView } from "react-native-safe-area-context";
import * as WebBrowser from "expo-web-browser";
import * as Linking from "expo-linking";
import { useLocalSearchParams } from "expo-router";
import * as Notifications from "expo-notifications";

import { registerForPushNotifications } from "../../lib/notifications";

WebBrowser.maybeCompleteAuthSession();

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

// CONFIGURATION
const WEBSITE_URL = "https://owner.zeriy.com";
const MOBILE_LOGIN_URL = `${WEBSITE_URL}/mobile-login`;
const AUTH_CALLBACK_URL = Linking.createURL("auth/callback");

const PRIMARY_COLOR = "#6C3CE9";
const SPLASH_BACKGROUND = "#080824";

const VALID_ROLES = ["owner", "doctor", "staff"];
const processedCodes = new Set();

const normalizeRole = (value) => {
  const role = String(value || "").trim().toLowerCase();
  return VALID_ROLES.includes(role) ? role : "owner";
};

const isMapsUrl = (url) =>
  (/^https?:\/\/(www\.)?google\.[a-z.]+\/maps/i.test(url) ||
    /^https?:\/\/maps\.google\.[a-z.]+/i.test(url) ||
    /^https?:\/\/(maps\.app\.goo\.gl|goo\.gl\/maps)/i.test(url)) &&
  !/\/maps\/embed/i.test(url);

const intentToHttps = (url) => {
  const match = url.match(/^intent:\/\/(.*?)#Intent;(.*)$/i);

  if (!match) return null;

  const scheme =
    (match[2].match(/scheme=([^;]+)/) || [])[1] || "https";

  return `${scheme}://${match[1]}`;
};

const openExternal = async (rawUrl) => {
  let url = rawUrl;

  if (/^intent:/i.test(url)) {
    url = intentToHttps(url) || url;
  }

  try {
    await Linking.openURL(url);
  } catch (error) {
    console.log("Could not open external URL:", url, error);

    Alert.alert(
      "Unable to open",
      "No app was found to open this link."
    );
  }
};

export default function HomeScreen() {
  const routeParams = useLocalSearchParams();

  const [source, setSource] = useState({
    uri: WEBSITE_URL,
  });

  const [showSplash, setShowSplash] = useState(true);
  const [canGoBack, setCanGoBack] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [pageLoading, setPageLoading] = useState(true);
  const [pageError, setPageError] = useState(false);

  const webViewRef = useRef(null);

  const fadeAnim = useRef(new Animated.Value(1)).current;

  const splashHidden = useRef(false);
  const splashTimer = useRef(null);

  const loginInProgress = useRef(false);
  const exchangeInProgress = useRef(false);
  const exchangeTimer = useRef(null);
  const exchangeNavigationSeen = useRef(false);

  const hideSplash = useCallback(() => {
    if (splashHidden.current) return;

    splashHidden.current = true;

    Animated.timing(fadeAnim, {
      toValue: 0,
      duration: 500,
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished) {
        setShowSplash(false);
      }
    });
  }, [fadeAnim]);

  // PAGE RETRY
  const retryPage = useCallback(() => {
    setPageError(false);
    setPageLoading(true);

    webViewRef.current?.reload();
  }, []);

  // GOOGLE LOGIN SESSION EXCHANGE
  const performSessionExchange = useCallback((code) => {
    if (!code || processedCodes.has(code)) {
      return;
    }

    processedCodes.add(code);

    exchangeInProgress.current = true;
    exchangeNavigationSeen.current = false;

    setAuthLoading(true);
    setPageError(false);

    const exchangeUrl =
      `${WEBSITE_URL}/api/mobile-auth/exchange?code=` +
      encodeURIComponent(code);

    if (exchangeTimer.current) {
      clearTimeout(exchangeTimer.current);
    }

    exchangeTimer.current = setTimeout(() => {
      if (exchangeInProgress.current) {
        exchangeInProgress.current = false;
        exchangeNavigationSeen.current = false;

        setAuthLoading(false);

        Alert.alert(
          "Login failed",
          "Session exchange timed out. Please try again."
        );
      }
    }, 30000);

    setSource({
      uri: exchangeUrl,
    });
  }, []);

  // HANDLE DEEP LINK PARAMETERS
  useEffect(() => {
    const code = routeParams?.code || routeParams?.auth_code;

    if (code) {
      performSessionExchange(String(code));
    }
  }, [routeParams, performSessionExchange]);

  // HANDLE INCOMING DEEP LINKS
  useEffect(() => {
    const handleUrlEvent = (event) => {
      if (!event?.url) return;

      try {
        const parsed = Linking.parse(event.url);

        const code =
          parsed.queryParams?.code ||
          parsed.queryParams?.auth_code;

        if (code) {
          performSessionExchange(String(code));
          return;
        }
      } catch (error) {
        console.log("Deep link parse error:", error);
      }

      const match = event.url.match(
        /[?&](?:code|auth_code)=([^&]+)/
      );

      if (match?.[1]) {
        performSessionExchange(
          decodeURIComponent(match[1])
        );
      }
    };

    const subscription = Linking.addEventListener(
      "url",
      handleUrlEvent
    );

    Linking.getInitialURL().then((url) => {
      if (url) {
        handleUrlEvent({ url });
      }
    });

    return () => subscription.remove();
  }, [performSessionExchange]);

  // GOOGLE LOGIN
  const handleGoogleLogin = useCallback(
    async (role = "owner") => {
      if (
        loginInProgress.current ||
        exchangeInProgress.current
      ) {
        return;
      }

      const normalizedRole = normalizeRole(role);

      loginInProgress.current = true;
      setAuthLoading(true);

      try {
        const loginUrl =
          `${MOBILE_LOGIN_URL}?role=${encodeURIComponent(
            normalizedRole
          )}`;

        const result = await WebBrowser.openAuthSessionAsync(
          loginUrl,
          AUTH_CALLBACK_URL
        );

        if (result.type === "success" && result.url) {
          let code = null;

          try {
            const parsed = Linking.parse(result.url);

            code =
              parsed.queryParams?.code ||
              parsed.queryParams?.auth_code;
          } catch (error) {
            console.log("Login URL parse error:", error);
          }

          if (!code) {
            const match = result.url.match(
              /[?&](?:code|auth_code)=([^&]+)/
            );

            if (match?.[1]) {
              code = decodeURIComponent(match[1]);
            }
          }

          if (code) {
            performSessionExchange(String(code));
          } else {
            setAuthLoading(false);

            Alert.alert(
              "Login failed",
              "Authentication code was not received."
            );
          }
        } else {
          setAuthLoading(false);
        }
      } catch (error) {
        console.error("Google login error:", error);

        if (!exchangeInProgress.current) {
          setAuthLoading(false);

          Alert.alert(
            "Login failed",
            error.message || "Unable to login."
          );
        }
      } finally {
        loginInProgress.current = false;
      }
    },
    [performSessionExchange]
  );

  // SEND LOCATION TO WEBSITE
  const sendLocationResult = useCallback((payload) => {
    const javascript = `
      (function() {
        window.dispatchEvent(
          new CustomEvent("zeriy:native-location", {
            detail: ${JSON.stringify(payload)}
          })
        );
      })();
      true;
    `;

    webViewRef.current?.injectJavaScript(javascript);
  }, []);

  // HANDLE WEBSITE MESSAGES
  const handleWebViewMessage = useCallback(
    async (event) => {
      const message = event.nativeEvent.data;

      if (message === "ZERIY_GOOGLE_LOGIN") {
        handleGoogleLogin("owner");
        return;
      }

      if (message === "ZERIY_REGISTER_PUSH") {
        try {
          const token = await registerForPushNotifications();

          if (!token) {
            throw new Error(
              "Unable to generate Expo push token."
            );
          }

          webViewRef.current?.injectJavaScript(`
            window.dispatchEvent(
              new CustomEvent("ZERIY_PUSH_TOKEN", {
                detail: ${JSON.stringify(token)}
              })
            );
            true;
          `);
        } catch (error) {
          console.error("Push registration error:", error);

          webViewRef.current?.injectJavaScript(`
            window.dispatchEvent(
              new CustomEvent("ZERIY_PUSH_ERROR", {
                detail: ${JSON.stringify(
                  error.message || "Push registration failed"
                )}
              })
            );
            true;
          `);
        }

        return;
      }

      let payload;

      try {
        payload = JSON.parse(message);
      } catch {
        return;
      }

      if (payload?.type === "ZERIY_GOOGLE_LOGIN") {
        handleGoogleLogin(payload.role);
        return;
      }

      if (payload?.type !== "ZERIY_GET_CURRENT_LOCATION") {
        return;
      }

      try {
        let permission =
          await Location.getForegroundPermissionsAsync();

        if (permission.status !== "granted") {
          permission =
            await Location.requestForegroundPermissionsAsync();
        }

        if (permission.status !== "granted") {
          sendLocationResult({
            requestId: payload.requestId,
            success: false,
            error: "Location permission was not granted.",
          });

          return;
        }

        const servicesEnabled =
          await Location.hasServicesEnabledAsync();

        if (!servicesEnabled) {
          sendLocationResult({
            requestId: payload.requestId,
            success: false,
            error: "Please turn on GPS/location services.",
          });

          return;
        }

        const position =
          await Location.getCurrentPositionAsync({
            accuracy: Location.Accuracy.High,
          });

        sendLocationResult({
          requestId: payload.requestId,
          success: true,
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracy: position.coords.accuracy,
        });
      } catch (error) {
        console.error("Native location error:", error);

        sendLocationResult({
          requestId: payload.requestId,
          success: false,
          error:
            error.message ||
            "Unable to get current location.",
        });
      }
    },
    [handleGoogleLogin, sendLocationResult]
  );

  // CONTROL EXTERNAL NAVIGATION
  const handleShouldStartLoadWithRequest = useCallback(
    (request) => {
      const { url } = request;

      if (request.isTopFrame === false) {
        return true;
      }

      if (url.includes("mobile-auth/exchange")) {
        return true;
      }

      if (!/^https?:\/\//i.test(url)) {
        if (/^(about:|data:|blob:|javascript:)/i.test(url)) {
          return true;
        }

        openExternal(url);
        return false;
      }

      if (isMapsUrl(url)) {
        openExternal(url);
        return false;
      }

      if (
        url.includes("accounts.google.com") ||
        (url.startsWith(WEBSITE_URL) &&
          url.includes("/mobile-login"))
      ) {
        let interceptedRole = "owner";

        try {
          const parsedUrl = new URL(url);
          const roleParam = parsedUrl.searchParams.get("role");

          if (roleParam) {
            interceptedRole = normalizeRole(roleParam);
          }
        } catch {}

        handleGoogleLogin(interceptedRole);
        return false;
      }

      return true;
    },
    [handleGoogleLogin]
  );

  // NAVIGATION STATE
  const handleNavigationChange = useCallback((navState) => {
    setCanGoBack(navState.canGoBack);

    const url = navState.url || "";

    const isExchangeUrl =
      url.includes("mobile-auth/exchange");

    if (
      exchangeInProgress.current &&
      isExchangeUrl
    ) {
      exchangeNavigationSeen.current = true;
    }

    if (
      exchangeInProgress.current &&
      (exchangeNavigationSeen.current || !isExchangeUrl) &&
      url.startsWith(WEBSITE_URL) &&
      !isExchangeUrl
    ) {
      exchangeInProgress.current = false;
      exchangeNavigationSeen.current = false;

      if (exchangeTimer.current) {
        clearTimeout(exchangeTimer.current);
        exchangeTimer.current = null;
      }

      setAuthLoading(false);
    }
  }, []);

  // PAGE LOADING COMPLETE
  const handleLoadEnd = useCallback(() => {
    setPageLoading(false);

    if (splashTimer.current) {
      clearTimeout(splashTimer.current);
    }

    splashTimer.current = setTimeout(() => {
      hideSplash();
    }, 700);
  }, [hideSplash]);

  // WEBVIEW ERROR
  const handleWebViewError = useCallback(
    (event) => {
      console.log("WebView error:", event.nativeEvent);

      setPageLoading(false);
      setPageError(true);

      hideSplash();

      if (exchangeInProgress.current) {
        exchangeInProgress.current = false;
        exchangeNavigationSeen.current = false;

        if (exchangeTimer.current) {
          clearTimeout(exchangeTimer.current);
          exchangeTimer.current = null;
        }

        setAuthLoading(false);

        Alert.alert(
          "Login failed",
          "Unable to establish your session."
        );
      }
    },
    [hideSplash]
  );

  // HTTP ERROR
  const handleHttpError = useCallback((event) => {
    const { url, statusCode } = event.nativeEvent;

    console.log("HTTP error:", statusCode, url);

    if (
      exchangeInProgress.current &&
      url.includes("/api/mobile-auth/exchange")
    ) {
      exchangeInProgress.current = false;
      exchangeNavigationSeen.current = false;

      if (exchangeTimer.current) {
        clearTimeout(exchangeTimer.current);
        exchangeTimer.current = null;
      }

      setAuthLoading(false);

      Alert.alert(
        "Authentication error",
        `Server error: ${statusCode}`
      );
    }
  }, []);

  // NOTIFICATION NAVIGATION
  useEffect(() => {
    const handleNotificationTap = (response) => {
      const data =
        response.notification.request.content.data;

      const notificationUrl = data?.url;

      if (
        typeof notificationUrl !== "string" ||
        !notificationUrl.startsWith("/") ||
        notificationUrl.startsWith("//")
      ) {
        return;
      }

      setPageError(false);
      setPageLoading(true);

      setSource({
        uri: `${WEBSITE_URL}${notificationUrl}`,
      });
    };

    const subscription =
      Notifications.addNotificationResponseReceivedListener(
        handleNotificationTap
      );

    Notifications.getLastNotificationResponseAsync()
      .then((response) => {
        if (response) {
          handleNotificationTap(response);
        }
      })
      .catch((error) => {
        console.log("Notification response error:", error);
      });

    return () => subscription.remove();
  }, []);

  // ANDROID BACK BUTTON
  useEffect(() => {
    const backAction = () => {
      if (showSplash || authLoading) {
        return true;
      }

      if (canGoBack && webViewRef.current) {
        webViewRef.current.goBack();
        return true;
      }

      return false;
    };

    const handler = BackHandler.addEventListener(
      "hardwareBackPress",
      backAction
    );

    return () => handler.remove();
  }, [canGoBack, showSplash, authLoading]);

  // CLEANUP
  useEffect(() => {
    return () => {
      if (splashTimer.current) {
        clearTimeout(splashTimer.current);
      }

      if (exchangeTimer.current) {
        clearTimeout(exchangeTimer.current);
      }
    };
  }, []);

  // UI
  return (
    <View style={styles.container}>
      <StatusBar
        backgroundColor={SPLASH_BACKGROUND}
        barStyle="light-content"
        translucent={false}
      />

      <SafeAreaView
        style={styles.safeArea}
        edges={["top"]}
      >
        <WebView
          ref={webViewRef}
          source={source}
          style={styles.webview}

          javaScriptEnabled={true}
          domStorageEnabled={true}
          sharedCookiesEnabled={true}
          thirdPartyCookiesEnabled={true}

          cacheEnabled={true}
          cacheMode="LOAD_DEFAULT"

          androidLayerType="hardware"
          mixedContentMode="never"

          originWhitelist={["http://*", "https://*"]}
          setSupportMultipleWindows={false}

          startInLoadingState={false}
          javaScriptCanOpenWindowsAutomatically={true}

          onMessage={handleWebViewMessage}

          onShouldStartLoadWithRequest={
            handleShouldStartLoadWithRequest
          }

          onNavigationStateChange={
            handleNavigationChange
          }

          onLoadStart={() => {
            setPageLoading(true);
            setPageError(false);
          }}

          onLoadEnd={handleLoadEnd}

          onError={handleWebViewError}
          onHttpError={handleHttpError}

          onRenderProcessGone={() => {
            console.log("WebView process gone");
            webViewRef.current?.reload();
          }}

          onContentProcessDidTerminate={() => {
            console.log("WebView content process terminated");
            webViewRef.current?.reload();
          }}
        />

        {/* PAGE ERROR */}
        {pageError && !showSplash && (
          <View style={styles.errorContainer}>
            <Text style={styles.errorTitle}>
              Unable to load Zeriy
            </Text>

            <Text style={styles.errorMessage}>
              Please check your internet connection and try again.
            </Text>

            <Pressable
              style={styles.retryButton}
              onPress={retryPage}
            >
              <Text style={styles.retryText}>
                Try Again
              </Text>
            </Pressable>
          </View>
        )}

      </SafeAreaView>

      {/* AUTH LOADING */}
      {authLoading && !showSplash && (
        <View style={styles.authLoading}>
          <ActivityIndicator
            size="large"
            color={PRIMARY_COLOR}
          />

          <Text style={styles.loadingText}>
            Signing you in...
          </Text>
        </View>
      )}

      {/* INITIAL SPLASH */}
      {showSplash && (
        <Animated.View
          style={[
            styles.splashScreen,
            { opacity: fadeAnim },
          ]}
        >
          <Image
            source={require("@/assets/images/icon.png")}
            style={styles.logo}
            resizeMode="contain"
          />

          <Text style={styles.tagline}>
            Made Simpler & Much Faster
          </Text>

          <ActivityIndicator
            size="small"
            color="#FFFFFF"
            style={styles.splashLoader}
          />
        </Animated.View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: SPLASH_BACKGROUND,
  },

  safeArea: {
    flex: 1,
    backgroundColor: PRIMARY_COLOR,
  },

  webview: {
    flex: 1,
    backgroundColor: "#FFFFFF",
  },

  splashScreen: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: SPLASH_BACKGROUND,
    justifyContent: "center",
    alignItems: "center",
    zIndex: 9999,
    elevation: 9999,
  },

  logo: {
    width: 230,
    height: 230,
    borderRadius: 70,
    marginBottom: 20,
  },

  tagline: {
    fontSize: 19,
    fontWeight: "600",
    color: "#FFFFFF",
    letterSpacing: 1,
    textAlign: "center",
  },

  splashLoader: {
    marginTop: 25,
  },

  authLoading: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "rgba(255,255,255,0.94)",
    justifyContent: "center",
    alignItems: "center",
    zIndex: 100,
  },

  loadingText: {
    marginTop: 15,
    fontSize: 15,
    fontWeight: "600",
    color: "#333333",
  },

  errorContainer: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "#FFFFFF",
    justifyContent: "center",
    alignItems: "center",
    padding: 25,
  },

  errorTitle: {
    fontSize: 21,
    fontWeight: "700",
    color: "#171717",
    marginBottom: 10,
  },

  errorMessage: {
    fontSize: 14,
    color: "#666666",
    textAlign: "center",
    lineHeight: 22,
    marginBottom: 25,
  },

  retryButton: {
    backgroundColor: PRIMARY_COLOR,
    paddingHorizontal: 35,
    paddingVertical: 13,
    borderRadius: 10,
  },

  retryText: {
    color: "#FFFFFF",
    fontSize: 15,
    fontWeight: "700",
  },
});
