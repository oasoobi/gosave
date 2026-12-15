import { ActionSheetIOS } from "react-native";

import {
  ADAPTER_KINDS,
  KNOWN_LAND_PAGE_API_BASES,
  createAdapterByKind,
} from "@/engine/adapters/ad-hoc";
import type { ScraperAdapter } from "@/engine/types";

function showSheet(
  title: string,
  message: string,
  options: string[],
): Promise<number | null> {
  return new Promise((resolve) => {
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title,
        message,
        options: [...options, "キャンセル"],
        cancelButtonIndex: options.length,
      },
      (index) => resolve(index === options.length ? null : index),
    );
  });
}

/** 未対応サイトのとき、利用者に形式を選ばせてアダプタを返す。キャンセルは null */
export async function chooseAdapter(
  hostname: string,
): Promise<ScraperAdapter | null> {
  const picked = await showSheet(
    "対応形式を選択",
    `${hostname} に対応するアダプタがありません。どの形式で試しますか？`,
    ADAPTER_KINDS.map((k) => k.label),
  );
  if (picked === null) return null;

  const { kind } = ADAPTER_KINDS[picked];
  if (kind !== "land-page") return createAdapterByKind(kind, hostname);

  const api = await showSheet(
    "APIホストを選択",
    "Land Page 系の API ホスト",
    KNOWN_LAND_PAGE_API_BASES,
  );
  if (api === null) return null;

  return createAdapterByKind(kind, hostname, {
    apiBase: KNOWN_LAND_PAGE_API_BASES[api],
  });
}
