import React, { useEffect, useState } from "react";
import { View, StyleSheet } from "react-native";
import { Image } from "expo-image";
import { useVideoPlayer } from "expo-video";
import type { VideoThumbnail as VideoThumbnailType } from "expo-video";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";

type Props = {
  uri: string;
  width?: number;
  height?: number;
  onGenerated?: (
    uri: string,
    width: number,
    height: number
  ) => void;
};

export function VideoThumbnail({
  uri,
  width = 56,
  height = 56,
  onGenerated
}: Props) {
  const player = useVideoPlayer(uri);
  const [thumbnail, setThumbnail] =
    useState<VideoThumbnailType | null>(null);

  useEffect(() => {
    let cancelled = false;
    let generated = false;

    const generate = async () => {
      if (generated) return;
      generated = true;

      try {
        const result = await player.generateThumbnailsAsync([1]);

        if (!cancelled && result.length > 0) {
          const thumbnail = result[0];

          setThumbnail(thumbnail);

          const imageRef = await ImageManipulator
            .manipulate(thumbnail)
            .renderAsync();

          const file = await imageRef.saveAsync({
            compress: 0.9,
            format: SaveFormat.JPEG,
          });

          onGenerated?.(
            file.uri,
            thumbnail.width,
            thumbnail.height
          );

          if (!cancelled) {
            onGenerated?.(file.uri);
          }
        }
      } catch (error) {
        console.warn("Thumbnail generation failed:", error);
      }
    };

    const subscription = player.addListener(
      "statusChange",
      ({ status }) => {
        if (status === "readyToPlay") {
          void generate();
        }
      }
    );

    // 既に読み込み済みの場合
    if (player.status === "readyToPlay") {
      void generate();
    }

    return () => {
      cancelled = true;
      subscription.remove();
    };
  }, [player]);


  return (
    <View style={[styles.container, { width, height }]}>
      {thumbnail && (
        <Image
          source={thumbnail}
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
