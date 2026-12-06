import React from 'react';
import {
  EmbedBlockRenderer,
  dispatchVideoSeekEvent,
  type VideoSeekEventDetail,
} from './EmbedBlockRenderer';

export { dispatchVideoSeekEvent, type VideoSeekEventDetail };

interface BlendedVideoEmbedProps {
  source: string;
  offlineAssetId?: string;
  title?: string;
  rawDirective: string;
  isLightPaper: boolean;
  isSepiaPaper?: boolean;
  onPinTimestamp?: (formattedTime: string) => void;
  onReplaceDirective?: (oldDirective: string, newDirective: string) => void;
}

export const BlendedVideoEmbed: React.FC<BlendedVideoEmbedProps> = (props) => (
  <EmbedBlockRenderer kind="video" {...props} />
);
