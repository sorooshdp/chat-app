export interface User {
  id: number;
  created_at: string;
  name: string | null;
  email: string;
  pass: string;
  avatar_url: string | null;
  last_seen: string | null;
  status: string | null;
}

export interface Message {
  id: number;
  created_at: string;
  sender_id: number;
  content: string | null;
  conversation_id: number;
  is_edited: boolean;
  is_deleted: boolean;
  reply_to_id: number | null;
}

export type MessageWithSender = Message & {
  sender: { id: number; name: string | null; avatar_url: string | null };
  reply_to: { content: string | null; sender: { name: string | null } } | null;
};

export type ParticipantRole = 'owner' | 'member';

export type ConversationParticipantUser = Pick<
  User,
  'id' | 'name' | 'avatar_url' | 'status' | 'last_seen'
>;

export interface ConversationParticipant {
  user: ConversationParticipantUser;
  role: ParticipantRole;
  last_read_message_id: number;
}

export interface ConversationWithDetails {
  id: number;
  created_at: string;
  type: string | null;
  name: string | null;
  /** Everyone except the viewer, ordered by joined_at then id. */
  participants: ConversationParticipant[];
  /** The viewer's own membership (used for owner controls and "You"). */
  viewer: ConversationParticipant;
  last_message: Pick<Message, 'content' | 'created_at' | 'sender_id'> | null;
  unread_count: number;
  viewer_role: ParticipantRole;
  viewer_last_read_message_id: number;
}
