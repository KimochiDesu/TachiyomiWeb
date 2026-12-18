package android.widget;

/*
 * Copyright (C) Contributors to the Suwayomi project
 *
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

public class Toast {
    public static final int LENGTH_LONG = 1;
    public static final int LENGTH_SHORT = 0;

    private CharSequence text;

    private Toast(CharSequence text) {
        this.text = text;
    }

    public Toast(android.content.Context context) {
        throw new RuntimeException("Stub!");
    }

    public void show() {
        System.out.printf("made a Toast: \"%s\"\n", text.toString());
        remember(text.toString());
    }

    // Tachiyomi Web: the latest toasts, numbered, so a settings change can show what the extension said (a failed
    // login says why only in a toast).
    private static final java.util.ArrayDeque<String> recent = new java.util.ArrayDeque<>();
    private static long shown = 0;

    private static synchronized void remember(String text) {
        recent.addLast(text);
        if (recent.size() > 50) recent.removeFirst();
        shown++;
    }

    /** How many toasts were shown so far; pass it to {@link #shownSince} later. */
    public static synchronized long shownCount() {
        return shown;
    }

    /** The texts of the toasts shown after {@link #shownCount} returned {@code count}, oldest first. */
    public static synchronized java.util.List<String> shownSince(long count) {
        int n = (int) Math.min(shown - count, recent.size());
        java.util.List<String> all = new java.util.ArrayList<>(recent);
        return all.subList(all.size() - n, all.size());
    }

    public void cancel() {
        throw new RuntimeException("Stub!");
    }

    public void setView(android.view.View view) {
        throw new RuntimeException("Stub!");
    }

    public android.view.View getView() {
        throw new RuntimeException("Stub!");
    }

    public void setDuration(int duration) {
        throw new RuntimeException("Stub!");
    }

    public int getDuration() {
        throw new RuntimeException("Stub!");
    }

    public void setMargin(float horizontalMargin, float verticalMargin) {
        throw new RuntimeException("Stub!");
    }

    public float getHorizontalMargin() {
        throw new RuntimeException("Stub!");
    }

    public float getVerticalMargin() {
        throw new RuntimeException("Stub!");
    }

    public void setGravity(int gravity, int xOffset, int yOffset) {
        throw new RuntimeException("Stub!");
    }

    public int getGravity() {
        throw new RuntimeException("Stub!");
    }

    public int getXOffset() {
        throw new RuntimeException("Stub!");
    }

    public int getYOffset() {
        throw new RuntimeException("Stub!");
    }

    public static Toast makeText(android.content.Context context, java.lang.CharSequence text, int duration) {
        return new Toast(text);
    }

    public static android.widget.Toast makeText(android.content.Context context, int resId, int duration) throws android.content.res.Resources.NotFoundException {
        throw new RuntimeException("Stub!");
    }

    public void setText(int resId) {
        throw new RuntimeException("Stub!");
    }

    public void setText(java.lang.CharSequence s) {
        throw new RuntimeException("Stub!");
    }
}