import React, { useEffect, useRef, useState } from "react";
import { View, StyleSheet } from "react-native";
import { Image } from "expo-image";
import { useVideoPlayer } from "expo-video";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";

type Props = {
  uri: string;
  width?: number;
  height?: number;
  onGenerated?: (uri: string, width: number, height: number) => void;
};

export function VideoThumbnail({
  uri,
  width = 56,
  height = 56,
  onGenerated,
}: Props) {
  // 生成専用なので、最初から無音・停止状態にしておく
  const player = useVideoPlayer(uri, (p) => {
    p.muted = true;
    p.volume = 0;
    p.loop = false;
    p.pause();
  });

  const [thumbUri, setThumbUri] = useState<string | null>(null);

  // 親の再レンダリングで effect が走り直さないよう ref で持つ
  const onGeneratedRef = useRef(onGenerated);
  onGeneratedRef.current = onGenerated;

  useEffect(() => {
    let cancelled = false;
    let started = false;

    const generate = async () => {
      if (started) return;
      started = true;

      try {
        const [thumb] = await player.generateThumbnailsAsync([1]);
        if (cancelled || !thumb) return;

        const image = await ImageManipulator.manipulate(thumb).renderAsync();
        const file = await image.saveAsync({
          compress: 0.9,
          format: SaveFormat.JPEG,
        });
        if (cancelled) return;

        setThumbUri(file.uri);
        onGeneratedRef.current?.(file.uri, file.width, file.height);
      } catch (error) {
        console.warn("Thumbnail generation failed:", error);
      }
    };

    const subscription = player.addListener("statusChange", ({ status }) => {
      if (status === "readyToPlay") void generate();
    });

    // すでに読み込み済みの場合
    if (player.status === "readyToPlay") void generate();

    return () => {
      cancelled = true;
      subscription.remove();
      player.pause();
    };
  }, [player]);

  return (
    <View style={[styles.container, { width, height }]}>
      {thumbUri && (
        <Image
          source={{ uri: thumbUri }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderRadius: 12,
    overflow: "hidden",
    backgroundColor: "rgba(128,128,128,0.2)",
  },
});
