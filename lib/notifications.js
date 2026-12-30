
import * as Notifications from "expo-notifications";
import * as Device from "expo-device";
import Constants from "expo-constants";
import { Platform } from "react-native";

// Show notifications when Zeriy is open.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
});

let registrationPromise = null;

/**
 * Register the device for Expo Push Notifications.
 * Returns the Expo push token or throws an error.
 */
export async function registerForPushNotifications() {
  // Prevent duplicate registration requests.
  if (registrationPromise) {
    return registrationPromise;
  }

  registrationPromise = registerDevice();

  try {
    return await registrationPromise;
  } finally {
    registrationPromise = null;
  }
}

async function registerDevice() {
  try {
    // Push notifications require a physical device.
    if (!Device.isDevice) {
      throw new Error(
        "Push notifications require a physical device."
      );
    }

    // Configure Android notification channel before requesting permission.
    if (Platform.OS === "android") {
      await Notifications.setNotificationChannelAsync("default", {
        name: "Zeriy Notifications",
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: "#6C3CE9",
        sound: "default",
        enableVibrate: true,
        enableLights: true,
      });
    }

    // Check existing notification permission.
    let permission = await Notifications.getPermissionsAsync();

    // Request permission if it has not already been granted.
    if (permission.status !== "granted") {
      if (!permission.canAskAgain) {
        throw new Error(
          "Notification permission is blocked. Please enable it in your device settings."
        );
      }

      permission = await Notifications.requestPermissionsAsync();
    }

    if (permission.status !== "granted") {
      throw new Error(
        "Notification permission denied. Please allow notifications for Zeriy."
      );
    }

    // Get the EAS project ID.
    const projectId =
      Constants.expoConfig?.extra?.eas?.projectId ||
      Constants.easConfig?.projectId;

    if (!projectId) {
      throw new Error(
        "EAS project ID not found. Check your app.json or app.config.js."
      );
    }

    // Generate Expo Push Token.
    const response = await Notifications.getExpoPushTokenAsync({
      projectId,
    });

    const expoPushToken = response?.data;

    if (!expoPushToken || !expoPushToken.startsWith("ExponentPushToken[")) {
      throw new Error("Unable to generate a valid Expo Push Token.");
    }

    console.log("ZERIY EXPO PUSH TOKEN:", expoPushToken);

    return expoPushToken;
  } catch (error) {
    console.error(
      "Zeriy push notification registration failed:",
      error
    );

    throw error;
  }
}
