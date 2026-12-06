import React from 'react';
import { EmbedBlockRenderer } from './EmbedBlockRenderer';

interface BlendedWebEmbedProps {
  url: string;
  offlineAssetId?: string;
  title?: string;
  rawDirective: string;
  isLightPaper: boolean;
  isSepiaPaper?: boolean;
  onReplaceDirective?: (oldDirective: string, newDirective: string) => void;
}

export const BlendedWebEmbed: React.FC<BlendedWebEmbedProps> = ({ url, ...rest }) => (
  <EmbedBlockRenderer kind="web" source={url} {...rest} />
);
