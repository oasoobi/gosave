import { Image } from "expo-image";
import React, { useEffect, useRef, useState } from "react";
import { View } from "react-native";

import {
  getCachedThumbnail,
  requestVideoThumbnail,
} from "@/lib/video-thumbnail-queue";

type Props = {
  uri: string;
  width?: number;
  height?: number;
  onGenerated?: (sourceUri: string, uri: string, width: number, height: number) => void;
};

export const VideoThumbnail = React.memo(function VideoThumbnail({
  uri,
  width = 56,
  height = 56,
  onGenerated,
}: Props) {
  // リサイクル時に前の動画サムネイルが1フレームも残らないよう sourceUri と組で保持する
  const [generated, setGenerated] = useState<{
    sourceUri: string;
    uri: string;
  } | null>(null);

  const cached = getCachedThumbnail(uri);
  const thumbUri =
    cached?.uri ?? (generated?.sourceUri === uri ? generated.uri : null);

  // 親の再レンダリングで effect が走り直さないよう ref で持つ
  const onGeneratedRef = useRef(onGenerated);
  onGeneratedRef.current = onGenerated;

  useEffect(() => {
    const hit = getCachedThumbnail(uri);
    if (hit) {
      onGeneratedRef.current?.(uri, hit.uri, hit.width, hit.height);
      return;
    }

    let cancelled = false;
    const { promise, cancel } = requestVideoThumbnail(uri);

    void promise.then((result) => {
      if (cancelled || !result) return;
      setGenerated({ sourceUri: uri, uri: result.uri });
      onGeneratedRef.current?.(uri, result.uri, result.width, result.height);
    });

    return () => {
      cancelled = true;
      cancel();
    };
  }, [uri]);

  return (
    <View
      className="overflow-hidden rounded-[12px] bg-[#808080]/20"
      style={{ width, height }}
    >
      {thumbUri && (
        <Image
          source={{ uri: thumbUri }}
          recyclingKey={thumbUri}
          transition={0}
          style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }}
          contentFit="cover"
        />
      )}
    </View>
  );
});
