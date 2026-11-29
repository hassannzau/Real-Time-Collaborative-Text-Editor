package com.collab.editor.web;

import java.security.Principal;
import java.util.Map;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.server.ServerHttpRequest;
import org.springframework.messaging.simp.config.MessageBrokerRegistry;
import org.springframework.web.socket.WebSocketHandler;
import org.springframework.web.socket.config.annotation.EnableWebSocketMessageBroker;
import org.springframework.web.socket.config.annotation.StompEndpointRegistry;
import org.springframework.web.socket.config.annotation.WebSocketMessageBrokerConfigurer;
import org.springframework.web.socket.server.support.DefaultHandshakeHandler;

/**
 * STOMP over WebSocket.
 *
 * <ul>
 *   <li>Clients connect to {@code /ws}.
 *   <li>Messages a client sends to {@code /app/...} go to the @MessageMapping methods in
 *       {@link SyncController}.
 *   <li>{@code /topic/...} is broadcast to every subscriber; {@code /user/queue/...} goes to one
 *       connection only.
 * </ul>
 */
@Configuration
@EnableWebSocketMessageBroker
public class WebSocketConfig implements WebSocketMessageBrokerConfigurer {

    /**
     * Web pages allowed to open a WebSocket: the Vite dev server by default (see
     * app.allowed-origins in application.properties; the end-to-end tests use another port).
     */
    private final String[] allowedOrigins;

    public WebSocketConfig(@Value("${app.allowed-origins}") String[] allowedOrigins) {
        this.allowedOrigins = allowedOrigins;
    }

    @Override
    public void registerStompEndpoints(StompEndpointRegistry registry) {
        registry.addEndpoint("/ws")
                .setAllowedOrigins(allowedOrigins)
                .setHandshakeHandler(new AnonymousUserHandshakeHandler());
        // Handle the messages of one connection in the order they were sent
        // (so a client's second batch is never processed before its first).
        registry.setPreserveReceiveOrder(true);
    }

    @Override
    public void configureMessageBroker(MessageBrokerRegistry registry) {
        registry.enableSimpleBroker("/topic", "/queue");
        registry.setApplicationDestinationPrefixes("/app");
        registry.setUserDestinationPrefix("/user");
        // Deliver messages to each connection in the order they were published (seq order).
        registry.setPreservePublishOrder(true);
    }

    /**
     * There is no login, but Spring needs a "user" per connection to send messages to
     * /user/queue/... of just that connection. So every connection gets a random name.
     */
    static final class AnonymousUserHandshakeHandler extends DefaultHandshakeHandler {
        @Override
        protected Principal determineUser(
                ServerHttpRequest request, WebSocketHandler wsHandler, Map<String, Object> attributes) {
            String name = UUID.randomUUID().toString();
            return () -> name;
        }
    }
}
